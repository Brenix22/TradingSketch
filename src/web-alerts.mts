import {evaluateAlert, feedKey, rearm, reviseAlert, type AlertAPI, type AlertEvent, type PriceAlert, type Trigger} from './alerts.ts';
import {monitor} from './alert-feed.ts';
import {appLanguage} from './i18n.ts';
import {requestDelivery,deliver} from './web-notification.ts';

// One tab monitors all saved alerts; browsers without Web Locks stay session-only.
export function browserAlerts(profile=''):AlertAPI {
  const key='market-lens.tab-alerts.v1'+(profile?':'+profile:'');
  const shared=!!navigator.locks;
  const storage=()=>shared?localStorage:sessionStorage;
  let leader=!shared;
  let release:(()=>void)|undefined;
  let expiry:ReturnType<typeof setTimeout>|undefined;
  let failed=false;
  let revision:string|null=null;
  const feeds:Record<string,string>={};
  const monitors=new Map<string,()=>void>();
  let alerts:PriceAlert[]=[], log:Trigger[]=[];
  let notify=(event:AlertEvent)=>{};
  const ru=appLanguage==='ru';
  function restore(){
    const raw=storage().getItem(key);
    if(revision===raw) return;
    const saved=JSON.parse(raw??'null');
    if(Array.isArray(saved?.alerts)&&Array.isArray(saved?.log)) {
      alerts=saved.alerts; log=saved.log;
    } else if(raw===null){alerts=[];log=[];}
    else throw Error('Invalid alert data');
    revision=raw;
  }
  try {
    if(shared&&!localStorage.getItem(key)&&sessionStorage.getItem(key))
      localStorage.setItem(key,sessionStorage.getItem(key)!);
    restore();
  } catch { failed=true; }
  function persist(){
    const raw=JSON.stringify({alerts,log});
    storage().setItem(key,raw);
    revision=raw;
  }
  function reconcile(){
    clearTimeout(expiry);
    let deadline=Infinity;
    const now=Date.now();
    for(const a of alerts) if(a.expires!==null && (a.status==='active'||a.status==='paused')){
      if(a.expires<=now) a.status='expired';
      else deadline=Math.min(deadline,a.expires);
    }
    if(Number.isFinite(deadline)) expiry=setTimeout(()=>{reconcile();notify({op:'sync'});},Math.min(2147483647,deadline-now));
    const needed=new Set(leader?alerts.filter(a=>a.status==='active').map(feedKey):[]);
    for(const [id,stop] of monitors) if(!needed.has(id)){
      stop(); monitors.delete(id); delete feeds[id];
    }
    for(const id of needed) if(!monitors.has(id)){
      monitors.set(id,monitor(id,tick=>{
        if(!leader) return;
        for(const a of alerts){
          if(feedKey(a)!==id) continue;
          const event=evaluateAlert(a,tick);
          if(!event) continue;
          if(shared&&storage().getItem(key)!==revision){restore();break;}
          log=[event,...log].slice(0,100);
          try{persist();}catch{failed=true;}
          notify({op:'trigger',event,sound:a.sound,volume:a.volume});
          if(a.desktop && !deliver(event,()=>{
            window.focus();
            notify({op:'focus',id:event.id,instrument:event.instrument});
          })) failed=true;
          notify({op:'sync'});
        }
        reconcile();
      },state=>{feeds[id]=state; queueMicrotask(()=>notify({op:'sync'}));}));
    }
  }
  function elect(){
    if(!shared) return;
    const abort=new AbortController();
    window.addEventListener('pagehide',()=>{abort.abort();release?.();},{once:true});
    void navigator.locks.request(key,{signal:abort.signal},async()=>{
      leader=true;
      try{
        restore();reconcile();notify({op:'sync'});
        await new Promise<void>(resolve=>{release=resolve;});
      }finally{leader=false;release=undefined;reconcile();}
    }).catch(()=>{if(!abort.signal.aborted)failed=true;});
  }
  return {
    listen(fn){
      notify=fn;
      if(shared){
        window.addEventListener('storage',e=>{
          if(e.key!==key&&e.key!==null)return;
          restore();reconcile();notify({op:'sync'});
        });
        window.addEventListener('pageshow',e=>{if(e.persisted)elect();});
        elect();
      }
      reconcile();
    },
    audio:async()=>null,
    async run(cmd){
      if(cmd.op==='tray'||cmd.op==='import'||cmd.op==='audio')
        throw Error(ru?'Доступно в приложении Windows.':'Available in the Windows app.');
      if(cmd.op==='save'&&cmd.input.desktop&&navigator.userActivation?.isActive) await requestDelivery();
      if(cmd.op!=='list') {
        const apply=()=>{
          restore();
          const now=Date.now();
          const previous=alerts;
          if(cmd.op==='save'){
            const old=alerts.find(a=>a.id===cmd.id);
            if(cmd.id&&!old) throw Error(ru?'Оповещение удалено.':'Alert deleted.');
            const next=reviseAlert(cmd.input,now,old);
            alerts=[next,...alerts.filter(a=>a.id!==next.id)];
          } else if(cmd.op==='delete') alerts=alerts.filter(a=>a.id!==cmd.id);
          else if(cmd.op==='pause'||cmd.op==='resume')
            alerts=alerts.map(a=>a.id!==cmd.id?a:cmd.op==='pause'?{...a,status:'paused'}:rearm(a,now));
          try{persist();}catch(error){alerts=previous;throw error;}
          reconcile();
        };
        if(shared) await navigator.locks.request(key+'.edit',apply);
        else apply();
      }
      const native=globalThis.Notification?.permission==='granted';
      let warning=shared?(ru?'Для оповещений держите сайт открытым.':'Keep the site open for alerts.')
        :(ru?'Оповещения работают только в этой вкладке.':'Alerts run only in this tab.');
      if(alerts.some(a=>a.desktop)&&!native) warning+=ru?' Разрешите уведомления в браузере.':' Allow browser notifications.';
      if(failed) warning+=ru?' Проверьте доступ к хранилищу и уведомлениям.':' Check site storage and notification permissions.';
      return structuredClone({alerts,log,feeds,custom:'',tray:false,native,warning});
    }
  };
}
