import type { Trigger } from './alerts.ts';

export async function requestDelivery(api=globalThis.Notification) {
  try {
    if(api?.permission==='default') await api.requestPermission();
  } catch { /* The in-app alert is still available. */ }
}

export function deliver(event:Trigger,focus:()=>void,api=globalThis.Notification) {
  if(api?.permission!=='granted') return false;
  try {
    const notice=new api([event.instrument,event.name].filter(Boolean).join(' · '),{
      body:[event.actual,event.detail,event.message].filter(Boolean).join(' · '),
      tag:event.id,silent:true
    });
    notice.onclick=()=>{notice.close();focus();};
    return true;
  } catch { return false; }
}
