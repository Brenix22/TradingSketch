import {alertNotice} from './alert-notice.ts';
import {appLanguage} from './i18n.ts';
import type { Trigger } from './alerts.ts';

export async function requestDelivery(api=globalThis.Notification) {
  try {
    if(api?.permission==='default') await api.requestPermission();
  } catch { /* The in-app alert is still available. */ }
}

export function deliver(event:Trigger,focus:()=>void,api=globalThis.Notification,condition?:string) {
  if(api?.permission!=='granted') return false;
  try {
    const {title,body}=alertNotice(event,condition,appLanguage);
    const notice=new api(title,{
      body,icon:'/icon.png',tag:event.id,silent:true
    });
    notice.onclick=()=>{notice.close();focus();};
    return true;
  } catch { return false; }
}
