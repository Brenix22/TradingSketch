import { app, BrowserWindow, Menu, Notification, Tray } from 'electron';
import { join } from 'node:path';
import { AlertStore } from './alert-store.ts';
import { monitor } from './alert-feed.ts';
import { feedKey, type AlertEvent, type Command, type Snapshot, type Trigger } from './alerts.ts';
import { SOURCE_LABELS, type DrawingBatch,type Instrument,type Source } from './model.ts';
import { appLocale, translate } from './i18n.ts';

export function startAlerts(win:BrowserWindow,directory=app.getPath('userData')) {
  const store=new AlertStore(join(directory,'alerts.sqlite'));
  const feeds=new Map<string,()=>void>();
  const status=new Map<string,string>();
  const notices=new Set<Notification>();
  const pending:AlertEvent[]=[];
  let listening=false;
  let disposed=false;
  const loading=()=>{listening=false;};
  win.webContents.on('did-start-loading',loading);
  let shown:number|undefined;
  let tray:Tray|undefined, exiting=false, warning='';
  function send(e:AlertEvent) {
    if (!listening) {
      if (e.op!=='sync') pending.push(e);
      return;
    }
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('alerts:event',e);
  }
  const sync=()=>send({op:'sync'});
  const show=()=>{
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  function updateTray(enabled:boolean) {
    if (!enabled) { tray?.destroy(); tray=undefined; return; }
    if (tray) return;
    tray=new Tray(join(__dirname,'../ui/icon.png'));
    tray.on('click',show);
    refreshTrayLabels();
  }
  function refreshTrayLabels() {
    tray?.setToolTip(translate('TradingSketch · Оповещения'));
    tray?.setContextMenu(Menu.buildFromTemplate([
      {label:translate('Открыть TradingSketch'),click:show},
      {label:translate('Выйти из TradingSketch'),click:()=>{exiting=true;show();win.close();}}
    ]));
  }
  try { updateTray(store.pref('tray')==='true'); } catch { warning='Не удалось создать значок в трее.'; }
  const beforeQuit=()=>{exiting=true;};
  app.on('before-quit',beforeQuit);
  const onClose=(e:{preventDefault():void})=>{
    if (!tray || exiting || win.webContents.isCrashed()) return;
    e.preventDefault();
    win.hide();
  };
  win.prependListener('close',onClose);
  const failure=()=>{
    warning='Windows не показала уведомление. Проверьте параметры уведомлений и режим «Не беспокоить».';
    sync();
  };
  function notify(e:Trigger) {
    if (!Notification.isSupported()) return failure();
    const [feed,symbol]=e.instrument.split(':');
    const time=new Date(e.time).toLocaleTimeString(appLocale);
    const label=translate(e.direction==='up'?'вверх':'вниз');
    const price=translate('Цена');
    try {
      const n=new Notification({title:'TradingSketch · '+symbol+' · '+(e.name||price),
        body:translate(SOURCE_LABELS[feed as Source])+' · '+time+'\n'+(e.detail??(translate('Пересечение')+' '+label+' '+e.price))+' · '+price+' '+e.actual+(e.message?'\n'+e.message:''),
        silent:true});
      notices.add(n);
      n.once('show',()=>{shown=Date.now();sync();});
      n.once('failed',()=>{notices.delete(n);failure();});
      n.once('close',()=>notices.delete(n));
      n.once('click',()=>{notices.delete(n);show();send({op:'focus',id:e.id,instrument:e.instrument});});
      n.show();
      setTimeout(()=>notices.delete(n),3600000).unref();
    } catch { failure(); }
  }

  function reconcile() {
    const wanted=new Set([...store.items.values()].filter(a=>a.status==='active').map(feedKey));
    for (const [k,stop] of feeds) if (!wanted.has(k)) {stop();feeds.delete(k);status.delete(k);}
    for (const k of wanted) if (!feeds.has(k)) {
      status.set(k,'Подключение…');
      feeds.set(k,monitor(k,t=>{if(disposed)return;
        try {
          const changes=store.tick(k,t);
          let triggered=false;
          for (const {a,event} of changes) if (event) {
            triggered=true;
            send({op:'trigger',event,sound:a.sound,volume:a.volume});
            if (a.desktop) notify(event);
          }
          if (triggered) { reconcile();sync(); }
        } catch { warning='Ошибка записи оповещений. Проверьте свободное место.';sync(); }
      },s=>{ if(!disposed && status.get(k)!==s) {status.set(k,s);sync();} }));
    }
  }
  store.expire(Date.now());
  reconcile();
  const clock=setInterval(()=>{
    try {if (store.expire(Date.now())) {reconcile();sync();}}
    catch { warning='Ошибка сохранения срока действия.';sync(); }
  },1000);
  function dispose(){
    if(disposed)return;
    disposed=true;
    app.off('before-quit',beforeQuit);
    win.off('close',onClose);
    win.off('closed',dispose);
    if(!win.isDestroyed())win.webContents.off('did-start-loading',loading);
    for(const n of notices){n.removeAllListeners();n.close();}
    notices.clear();
    clearInterval(clock);
    for (const stop of feeds.values()) stop();
    tray?.destroy();
    store.db.close();
  }
  win.once('closed',dispose);
  const run=(c:Command)=>{
    if (c.op==='list' && !listening) {
      listening=true;
      for (const e of pending.splice(0)) send(e);
    }
    if (c.op==='audio') return store.audio();
    if (c.op!=='list') {
      if (c.op==='tray' && typeof c.value==='boolean') updateTray(c.value);
      store.command(c);
      if(c.op==='sync-rule')sync();
      reconcile();
    }
    const result:Snapshot={alerts:[...store.items.values()],log:store.history(),feeds:Object.fromEntries(status),shown,
      custom:store.pref('sound'),tray:!!tray,native:Notification.isSupported(),warning:translate(warning)};
    return result;
  };
  function updateDrawings(market:Instrument,batch:DrawingBatch) {
    try{if(store.updateDrawings(market,batch)){reconcile();sync();}}
    catch{warning='Ошибка обновления привязки оповещения к рисунку.';sync();}
  }
  return {run,updateDrawings,refreshTrayLabels,dispose};
}
