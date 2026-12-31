import {conditionText} from './drawing-alert.ts';
import {presentationCache,presentationKey} from './alert-notice.ts';
import {beforeAuthStateChanged,type Auth} from 'firebase/auth';
import type {PriceAlert} from './alerts.ts';
import {appLanguage} from './i18n.ts';

const server='https://tradingsketch-alerts.tradingsketch.workers.dev';
export function backgroundAlerts(auth:Auth,uid:string){
  const t=(ru:string,en:string)=>appLanguage==='ru'?ru:en;
  const key='ts.push.'+uid;
  const read=():PriceAlert[]=>JSON.parse(localStorage.getItem('market-lens.tab-alerts.v1:'+uid)??'{}').alerts??[];
  const enabled=()=>!!uid&&!!localStorage.getItem(key);
  const supported='serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window&&!!navigator.locks;
  let busy=false,ready=false,dirty=false,stopped=false;
  const button=document.createElement('button'),status=document.createElement('small');
  button.type='button';button.className='background-alerts';
  status.setAttribute('role','status');status.className='background-status';
  function render(text=''){
    button.textContent=enabled()?t('Отключить фоновые уведомления','Disable background alerts'):t('Включить фоновые уведомления','Enable background alerts');
    status.textContent=text||(!enabled()?t('Cloudflare получит условия и push-подписку этого устройства. Binance Futures может быть недоступен.','Cloudflare will receive alert rules and this device’s push subscription. Binance Futures may be unavailable.'):'');
    button.disabled=busy;
  }
  function report(result:{events:unknown[];health?:{market:string;checked?:number;state?:string}[]}){
    window.dispatchEvent(new CustomEvent('ts-alert-history',{detail:result.events}));
    const health=result.health??[];
    const warnings=new Set<string>();
    for(const r of health){
      if(!r.checked)warnings.add(t('Ждём первой проверки','Awaiting first check'));
      else if(Date.now()-r.checked>150000||r.state==='missing')warnings.add(r.market+t(' · нет данных',' · no data'));
      else if(r.state==='sample')warnings.add(r.market+t(' · только снимок цены',' · price samples only'));
    }
    const total=read().filter(a=>a.desktop&&a.status==='active'&&!a.detached&&(a.expires===null||a.expires>Date.now())&&!a.instrument.startsWith('demo:')&&!a.instrument.startsWith('import:')).length;
    render([t('На сервере ','On server ')+health.length+'/'+total,...warnings].join('\n'));
  }
  async function request(op:string,data:object={}){
    const user=auth.currentUser;
    if(user?.uid!==uid)throw Error();
    const token=await user.getIdToken();
    const response=await fetch(server,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({op,device:localStorage.getItem(key),...data}),signal:AbortSignal.timeout(12000)});
    if(!response.ok)throw Error(String(response.status));
    return response.json();
  }
  async function disable(){
    ready=false;
    if(!enabled())return;
    const sub=await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();
    try{await request('off');}finally{await sub?.unsubscribe();}
    localStorage.removeItem(key);
    if('caches' in window)await caches.delete(presentationCache).catch(()=>{});
  }
  async function sync(enable=false){
    if(stopped||(!enable&&!enabled()))return;
    if(busy){dirty=true;return;}
    busy=true;dirty=false;
    render(t('Подключение…','Connecting…'));
    try{
      if(enable&&await Notification.requestPermission()!=='granted')throw Error('denied');
      const registration=await navigator.serviceWorker.register('/alert-sw.js',{scope:'/'});
      await navigator.serviceWorker.ready;
      let sub=await registration.pushManager.getSubscription();
      if(!sub&&enable){
        const {key:publicKey}=await (await fetch(server,{signal:AbortSignal.timeout(10000)})).json();
        sub=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey});
      }
      if(!sub)throw Error('denied');
      const all=read().filter(a=>a.desktop&&a.status==='active'&&!a.detached&&(a.expires===null||a.expires>Date.now()));
      const active=all.filter(a=>!a.instrument.startsWith('demo:')&&!a.instrument.startsWith('import:'));
      const rules=active.map(({id,armed,instrument,interval,price,condition,frequency,expires,target,previous,last})=>({
          id,armed,instrument,interval,price,condition,frequency,expires,previous,last,
          target:target?{kind:target.kind,anchors:target.anchors.map(({value,timestamp})=>({value,timestamp}))}:undefined
        }));
      const device=localStorage.getItem(key)??crypto.randomUUID();
      if(stopped)return;
      const result=await request('save',{device,subscription:sub.toJSON(),rules});
      if(stopped)return;
      localStorage.setItem(key,device);ready=true;
      // Push payloads omit rule labels. Keep only the localized wording on this device.
      try{
        const labels=Object.fromEntries(active.map(rule=>[rule.id,conditionText(rule)]));
        const cache=await caches.open(presentationCache);
        if(!stopped)await cache.put(presentationKey,Response.json({language:appLanguage,labels}));
      }catch{ /* A full cache must not disable delivery. */ }
      report(result);
    }catch(error){
      ready=false;
      render((error as Error).message==='denied'?t('Разрешите уведомления в браузере.','Allow browser notifications.'):
        t('Нет подтверждения сервера. Проверьте подключение.','Server did not confirm. Check your connection.'));
    }finally{
      busy=false;button.disabled=false;
      if(dirty&&enabled())window.setTimeout(()=>void sync(),500);
    }
  }
  function mount(){
    const banner=document.querySelector('#alerts-panel p[role=status]');
    if(!banner)return;
    banner.before(button,status);
    render();
    if(!uid||!supported){
      button.hidden=true;
      status.textContent=!uid?t('Войдите для фоновых уведомлений.','Sign in for background alerts.'):
        t('На iPhone добавьте сайт на экран «Домой» и откройте с иконки.','On iPhone add this site to your Home Screen and launch it there.');
      return;
    }
    button.onclick=async()=>{
      if(!enabled()){await sync(true);return;}
      button.disabled=true;
      try{await disable();render();window.dispatchEvent(new CustomEvent('ts-alert-history',{detail:[]}));}
      catch{render(t('Отключение не подтверждено. Повторите.','Could not confirm removal. Retry.'));}
    };
    const open=()=>{if(document.getElementById('alerts-panel')?.hidden)document.getElementById('alerts-tab')?.click();};
    navigator.serviceWorker.addEventListener('message',e=>{
      if(e.data==='ts-alert-open')open();
      if(e.data==='ts-alert-refresh')void sync();
    });
    if(location.search==='?alerts=1')open();
    window.addEventListener('online',()=>void sync());
    window.setInterval(async()=>{
      if(stopped||busy||!enabled()||document.hidden||document.getElementById('alerts-panel')?.hidden)return;
      if(!ready){void sync();return;}
      try{
        const result=await request('read');
        if(!enabled()||stopped||busy)return;
        if(result.registered)report(result);else void sync();
      }catch{ready=false;render(t('Нет связи с сервером','Server unavailable'));}
    },60000);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void sync();});
    beforeAuthStateChanged(auth,async user=>{
      if(user?.uid===uid)return;
      stopped=true;
      try{await disable();}catch{localStorage.removeItem(key);}
    });
    void sync();
  }
  return {mount,active:()=>ready&&enabled(),changed:()=>{if(enabled())void sync();}};
}
