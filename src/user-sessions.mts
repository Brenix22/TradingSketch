import type {User} from 'firebase/auth';
import {getFirestore,doc,onSnapshot,serverTimestamp,setDoc,deleteDoc,deleteField,type DocumentReference,type Timestamp} from 'firebase/firestore';
import {appLanguage} from './i18n.ts';
const t=(en:string,ru:string)=>appLanguage==='ru'?ru:en;
type Entry={device:string;at:Timestamp;login:number;closed?:boolean};
type Button=(name:string,run:()=>Promise<void>,cls?:string)=>HTMLButtonElement;
const device=typeof window.desktopGoogle==='function'?'Windows · TradingSketch':
 /iPhone|iPad/.test(navigator.userAgent)?'iOS · Web':/Android/.test(navigator.userAgent)?'Android · Web':
 /Edg\//.test(navigator.userAgent)?'Edge · Web':/Chrome/.test(navigator.userAgent)?'Chrome · Web':'Web';
const online=async(p:Promise<void>)=>Promise.race([p,new Promise<void>((_,reject)=>setTimeout(()=>reject({code:'unavailable'}),8000))]);

class Sessions{
 started=false;
 changed?:()=>void;
 private ready=false;
 private ref?:DocumentReference;
 private key='';
 private rows:Record<string,Entry>={};
 private unsubscribe?:()=>void;
 private stopped=false;
 async start(user:User,expire:()=>Promise<void>){
  if(this.started)return;
  this.started=true;
  const ref=this.ref=doc(getFirestore(),'profileSessions',user.uid);
  const end=async()=>{
   if(this.stopped)return;
   this.stopped=true;this.unsubscribe?.();
   await expire();
  };
  const check=async(force=true)=>{
   if(!navigator.onLine || this.stopped)return;
   try{
    if(force)await user.getIdToken(true);
    if(this.unsubscribe||this.stopped)return;
    const login=Number((await user.getIdTokenResult()).claims.auth_time);
    // Two online events may race while the first token refresh is pending.
    if(Number.isFinite(login)&&!this.stopped&&!this.unsubscribe)this.watch(ref,login,end);
   }catch(e){
    if(['auth/user-disabled','auth/user-token-expired','auth/invalid-user-token','auth/user-not-found'].includes((e as {code:string}).code))await end();
   }
  };
  window.addEventListener('online',()=>check());
  setInterval(()=>{if(!document.hidden)void check()},15*60*1000);
  await check(false);
 }
 private watch(ref:DocumentReference,login:number,expire:()=>Promise<void>){
  const keyName='ts-device-id';
  let id=localStorage.getItem(keyName);
  if(!id||!/^[-a-f0-9]{36}$/.test(id)){id=crypto.randomUUID();localStorage.setItem(keyName,id)}
  const key=this.key='device_'+id;
  let registered=false;
  this.unsubscribe=onSnapshot(ref,{includeMetadataChanges:true},snap=>{
   if(this.stopped||snap.metadata.hasPendingWrites||snap.metadata.fromCache)return;
   const data=snap.data()??{};
   const current=data[key] as Entry|undefined;
   if(login<=Number(data.until?.seconds??0)||(current?.closed && login<=current.login)){
    void expire();return;
   }
   this.ready=!!current && !current.closed && current.login===login;
   this.rows=Object.fromEntries(Object.entries(data).filter(([k,v])=>k.startsWith('device_')&&v?.at?.seconds&&!v.closed&&typeof v.device==="string"&&Number.isFinite(v.at.seconds)&&Number.isFinite(v.login)&&v.login>Number(data.until?.seconds??0)));
   if(!registered){
    registered=true;
    const stop=this.unsubscribe;
    void setDoc(ref,{[key]:{device,login,closed:false,at:serverTimestamp()}},{merge:true}).catch(()=>{
     if(this.stopped||this.unsubscribe!==stop)return;
     stop?.();this.unsubscribe=undefined;this.ready=false;this.changed?.();
    });
   }
   this.changed?.();
  },()=>{this.unsubscribe=undefined;this.ready=false;this.changed?.()});
 }
 async leave(){
  this.stopped=true;this.unsubscribe?.();
  if(this.key&&this.ref&&navigator.onLine)await online(setDoc(this.ref,{[this.key]:deleteField()},{merge:true})).catch(()=>{});
 }
 async clear(){
  // Stop registration before deleting, even when its first write is unconfirmed.
  this.stopped=true;this.unsubscribe?.();this.unsubscribe=undefined;this.ready=false;
  try{
   if(this.ref)await online(deleteDoc(this.ref));
  }catch(error){this.stopped=false;throw error}
 }
 render(area:HTMLElement,button:Button,text:(label:string)=>void,msg:(label:string)=>void){
  text(t('This device','Это устройство')+' · '+device);
  button(t('Log out here','Выйти на этом устройстве'),async()=>{area.closest('dialog')?.close();document.getElementById('login-action')?.click()});
  if(!this.ready||!this.ref){text(t('Other sessions are unavailable.','Другие сеансы сейчас недоступны.'));return}
  const ref=this.ref;
  text(t('Sessions registered in TradingSketch. Offline devices sign out when they reconnect.','Сеансы TradingSketch. Устройства без интернета выйдут при подключении.'));
  for(const [key,row] of Object.entries(this.rows)){
   if(key===this.key)continue;
   text(String(row.device)+' · '+new Date(row.at.seconds*1000).toLocaleString());
   button(t('End session','Завершить сеанс'),async()=>{
    await online(setDoc(ref,{[key]:{closed:true}},{merge:true}));
    setTimeout(()=>this.changed?.(),0);msg(t('Session ended.','Сеанс завершён.'));
   });
  }
  button(t('Log out everywhere','Выйти на всех устройствах'),async()=>{
   if(!confirm(t('Log out on all devices including this one?','Выйти на всех устройствах, включая это?'))){msg('');return}
   await online(setDoc(ref,{until:serverTimestamp()},{merge:true}));
  },'danger');
 }
}
export const sessions=new Sessions();
