import {getAuth} from 'firebase/auth';
import {getFirestore,doc,runTransaction,Bytes} from 'firebase/firestore/lite';
import {packWorkspace,unpackWorkspace} from './workspace-codec.ts';
import {mergeSyncRecords,syncChanges,type SyncRecords} from './sync-model.ts';
import type {AlertAPI} from './alerts.ts';
import {ruleRecord,receiveRule} from './alert-record.ts';

function validate(data:SyncRecords){
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid shared settings');
  for(const [key,value] of Object.entries(data)){
    if(typeof value!=='string')throw Error('Invalid shared value');
    if(key==='photo'){
      if(value.length>150000||!/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(value))throw Error('Invalid avatar');
    }else{
      if(!key.startsWith('rule:'))throw Error('Unknown shared record');
      const rule=JSON.parse(value);
      if(!rule)throw Error('Invalid rule');
      receiveRule(undefined,{op:'sync-rule',id:key.slice(5),rule},0);
    }
  }
  return data;
}

// Separate from the chart snapshot so older clients can still read and save charts.
export async function syncProfileItems(uid:string,api:AlertAPI){
  const photo='ts.avatar.'+uid,checkpoint='ts.shared.v1.'+uid;
  function guard(){
    if(getAuth().currentUser?.uid!==uid)throw Error('Profile changed');
  }
  guard();
  const base=validate(JSON.parse(localStorage.getItem(checkpoint)??'{}'));
  const local:SyncRecords=Object.create(null);
  const avatar=localStorage.getItem(photo);
  if(avatar)local.photo=avatar;
  for(const a of (await api.run({op:'list'})).alerts)local['rule:'+a.id]=ruleRecord(a);
  validate(local);
  const db=getFirestore(),ref=doc(db,'workspaces',uid,'settings','shared');
  const {records,outgoing}=await runTransaction(db,async tx=>{
    guard();
    const snapshot=await tx.get(ref);
    const payload=snapshot.data()?.payload;
    if(snapshot.exists()&&!(payload instanceof Bytes))throw Error('Invalid shared document');
    const remote=payload?validate(JSON.parse(await unpackWorkspace([payload.toUint8Array()]))):{};
    const {records,conflicts}=mergeSyncRecords(base,local,remote,'remote');
    // Keep an acknowledged one-shot trigger from being rearmed by a stale peer.
    for(const key of conflicts){
      if(!key.startsWith('rule:')||!local[key]||!remote[key])continue;
      const a=JSON.parse(local[key]),b=JSON.parse(remote[key]);
      if(a.armed>b.armed || (a.armed===b.armed && a.status==='triggered' && b.status==='active'))records[key]=local[key];
    }
    const outgoing=syncChanges(remote,records);
    if(outgoing.length){
      const data=await packWorkspace(JSON.stringify(records));
      if(data.length>950000)throw Error('Shared record too large');
      guard();
      tx.set(ref,{payload:Bytes.fromUint8Array(data)});
    }
    return {records,outgoing};
  });
  guard();
  const save=()=>localStorage.setItem(checkpoint,JSON.stringify(base));
  for(const k of outgoing)base[k]=records[k];
  if(outgoing.length)save();
  for(const key of syncChanges(local,records)){
    guard();
    if(key==='photo'){
      if(localStorage.getItem(photo)!==avatar)throw Error('Photo changed during sync');
      if(records.photo)localStorage.setItem(photo,records.photo);
      else localStorage.removeItem(photo);
      window.dispatchEvent(new Event('ts-avatar-change'));
    }else{
      await api.run({op:'sync-rule',id:key.slice(5),expected:local[key],rule:records[key]?JSON.parse(records[key]):undefined});
    }
    base[key]=records[key];
    save();
  }
}
