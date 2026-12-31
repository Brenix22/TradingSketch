import {packWorkspace,unpackWorkspace} from './workspace-codec.ts';
import {getAuth} from 'firebase/auth';
import {Bytes,doc,getDoc,getFirestore,runTransaction} from 'firebase/firestore/lite';
import {doc as liveDoc,getFirestore as liveDb,onSnapshot} from 'firebase/firestore';
import {validateSyncSnapshot,type SyncTransport,type SyncSnapshot} from './sync-model.ts';

function refs(uid:string){
 const db=getFirestore();
 const root=doc(db,'workspaces',uid);
 return {db,root,part:(index:number)=>doc(root,'parts',String(index))};
}
function header(data?:Record<string,unknown>){
 if(!data)return {revision:0,count:0};
 const {revision,count}=data;
 if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<1||
    typeof count!=='number'||!Number.isInteger(count)||count<1||count>16)throw Error('Invalid workspace');
 return {revision,count};
}
export function firestoreSync(uid:string):SyncTransport{
 const {db,root,part}=refs(uid);
 const user=()=>getAuth().currentUser;
 const guard=(account:string)=>{
  if(account!==uid||user()?.uid!==uid||!navigator.onLine)throw Error('Workspace unavailable');
 };
 let cached:SyncSnapshot|undefined;
 return {
    listen(changed,failed){
      // Only watch the revision. Keep multipart reads and commits server-authoritative.
      return onSnapshot(liveDoc(liveDb(),'workspaces',uid),snapshot=>{
        if(user()?.uid!==uid || snapshot.metadata.fromCache)return;
        const revision=snapshot.data()?.revision;
        if(typeof revision==='number' && cached?.revision!==revision)changed();
      },failed);
    },
  async profile(){return user()?.uid===uid?{id:uid,email:user()?.email??''}:null},
  async download(account){
   guard(account);
   const {revision,count}=header((await getDoc(root)).data());
   if(!count)return {revision:0,records:{}};
   if(cached?.revision===revision)return cached;
   const chunks:Uint8Array[]=[];
   for(let i=0;i<count;i++){
    guard(account);
    const data=(await getDoc(part(i))).data();
    if(data?.revision!==revision||!(data.payload instanceof Bytes))throw Error('Workspace changed');
    chunks.push(data.payload.toUint8Array());
   }
   guard(account);
   const json=await unpackWorkspace(chunks);
   return cached=validateSyncSnapshot({revision,records:JSON.parse(json)});
  },
  async upload(account,snapshot){
   guard(account);
   const bytes=await packWorkspace(JSON.stringify(snapshot.records));
   const size=480000,count=Math.ceil(bytes.length/size),revision=snapshot.revision+1;
   if(count>16)throw Error('Workspace too large');
   const saved=await runTransaction(db,async tx=>{
    const old=header((await tx.get(root)).data());
    guard(account);
    if(old.revision!==snapshot.revision)return null;
    tx.set(root,{revision,count});
    for(let i=0;i<count;i++)tx.set(part(i),{revision,payload:Bytes.fromUint8Array(bytes.slice(i*size,(i+1)*size))});
    for(let i=count;i<old.count;i++)tx.delete(part(i));
    return {revision,records:snapshot.records};
   },{maxAttempts:3});
   guard(account);
   if(saved)cached=saved;
   return saved;
  },
  async openLogin(){throw Error('Use profile')},
  async logout(){throw Error('Use profile')}
 };
}
export async function eraseWorkspace(uid:string){
 const {db,root,part}=refs(uid);
 await runTransaction(db,async tx=>{
  const {count}=header((await tx.get(root)).data());
  if(getAuth().currentUser?.uid!==uid)throw Error('Profile mismatch');
  for(let i=0;i<count;i++)tx.delete(part(i));
  tx.delete(doc(root,'settings','shared'));
  if(count)tx.delete(root);
 });
}
