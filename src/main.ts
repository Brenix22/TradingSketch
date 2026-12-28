import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, net, protocol, session, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { checkImage, type ImageAction } from './chart-image.ts';
import { saveChart } from './save-chart.ts';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { desktopGoogle } from './desktop-google.ts';
import { Worker } from 'node:worker_threads';
import type { Drawing, DrawingBatch, Instrument, LiveCandleEvent, PageRequest, Series, Source, SpotSource, SymbolName } from './model.ts';
import type { WorkerRequest } from './worker.ts';
import { formatInterval, marketError } from './market-errors.ts';
import {drawingTarget} from './drawing-alert.ts';
import { startAlerts } from './alert-service.ts';
import { desktopSync } from './sync-desktop.ts';
import type { SyncSnapshot } from './sync-model.ts';
import { appLanguage, translate, useUiLanguage } from './i18n.ts';

// Keep existing databases and Chromium storage across the TradingSketch rename.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  const profile = join(app.getPath('appData'), 'Analogue');
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
}

if (process.platform==='win32') {
  app.setAppUserModelId(app.isPackaged?'Analogue.Desktop':'Analogue.Development');
  app.setToastActivatorCLSID(app.isPackaged?'a723ffc9-5e85-442a-9c19-48e72118577a':'b13c43da-4662-46c2-80bd-08dda4268a43');
}
app.commandLine.appendSwitch('autoplay-policy','no-user-gesture-required');

const indexUrl = 'analogue://workspace/index.html';
const assets = new Map([
  ['/index.html', '../ui/index.html'],
  ['/profile.css', '../ui/profile.css'],
  ['/style.css', '../ui/style.css'],
  ['/appearance.css', '../ui/appearance.css'],
  ['/drawing.css', '../ui/drawing.css'],
  ['/workspace.css', '../ui/workspace.css'],
  ['/indicator-controls.css', '../ui/indicator-controls.css'],
  ['/settings.css', '../ui/settings.css'],
  ['/studies.css', '../ui/studies.css'],
  ['/layouts.css', '../ui/layouts.css'],
  ['/alerts.css', '../ui/alerts.css'],
  ['/intervals.css', '../ui/intervals.css'],
  ['/dist/ui.js', 'ui.js']
]);
protocol.registerSchemesAsPrivileged([{ scheme: 'analogue', privileges: { standard: true, secure: true } }]);
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (reason: Error) => void }>();
let nextId = 0;
let worker: Worker | undefined;
let nextLiveId = 0;
const liveOwners = new Map<number, { sender: WebContents; clientId: number; workerId: number }>();

function stopLive(sender: WebContents, id?: number): Promise<unknown> {
  const stopped = [];
  for (const [slot, owner] of liveOwners) {
    if (owner.sender !== sender || (id !== undefined && owner.clientId !== id)) continue;
    liveOwners.delete(slot);
    stopped.push(request({ op:'live-stop', id:owner.workerId }));
  }
  return Promise.all(stopped);
}

function request(message: WorkerRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    if (!worker) { reject(new Error('The local data worker is unavailable. Restart TradingSketch.')); return; }
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, message });
  });
}

function startWorker(directory:string) {
  worker = new Worker(join(__dirname, 'worker.js'), { workerData: join(directory, 'market.sqlite') });
  const current=worker;
  worker.on('message', (message: { live: LiveCandleEvent } | { id: number; result: unknown; error?: string }) => {
    if ('live' in message) {
      const owner = Array.from(liveOwners.values()).find(item => item.workerId === message.live.id);
      if (owner && !owner.sender.isDestroyed()) {
        owner.sender.send('market:live', { ...message.live, id: owner.clientId });
      }
      return;
    }
    const { id, result, error } = message;
    const item = pending.get(id);
    if (!item) return;
    pending.delete(id);
    if (error) item.reject(new Error(error));
    else item.resolve(result);
  });
  const fail = (error: Error) => {
    if(worker!==current)return;
    worker = undefined;
    for (const active of liveOwners.values()) {
      if (active.sender.isDestroyed()) continue;
      const event: LiveCandleEvent = { id: active.clientId, state: 'reconnecting', error: error.message };
      active.sender.send('market:live', event);
    }
    liveOwners.clear();
    for (const item of pending.values()) item.reject(error);
    pending.clear();
  };
  worker.on('error', fail);
  worker.on('exit', () => fail(new Error('The local data worker stopped. Restart TradingSketch.')));
}

function handle(channel: string, fn: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!event.senderFrame || event.senderFrame.url !== indexUrl || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Invalid window.');
    }
    return fn(event, ...args);
  });
}

let alertService:ReturnType<typeof startAlerts>|undefined;
function startWindow() {
  const smokeMode = process.env.ANALOGUE_SMOKE_MODE === '1';
  const window = new BrowserWindow({
    title: 'TradingSketch', width: 1450, height: 920, minWidth: 800, minHeight: 570,
    backgroundColor: '#000000',
    ...(process.platform === 'win32' ? {
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: { color: '#000000', symbolColor: '#ededed', height: 30 }
    } : {}),
    icon: join(__dirname, '../ui/icon.png'),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      backgroundThrottling: false
    }
  });
  window.setMenu(null);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event,url) => {
    if (url !== indexUrl) event.preventDefault();
  });
  const contents = window.webContents;
  handle('ui:language',(_event,language:unknown)=>{
    if (language!=='en' && language!=='ru') return;
    useUiLanguage(language);
    alertService?.refreshTrayLabels();
  });
  let profile:string|null|undefined;
  let selected=false;
  let confirmLogin:((ok:boolean)=>void)|undefined;
  handle('auth:google',()=>new Promise<string>((resolve,reject)=>{
    if(confirmLogin)return reject(Error('desktop-google-busy'));
    void desktopGoogle(undefined,300000,token=>new Promise<boolean>(done=>{
      confirmLogin=done;
      if(window.isMinimized())window.restore();
      window.show();
      window.focus();
      resolve(token);
    })).then(()=>{confirmLogin=undefined;},error=>{
      if(!String(error).includes('desktop-google-busy'))confirmLogin=undefined;
      reject(error);
    });
  }));
  handle('auth:confirmed',()=>confirmLogin?.(true));
  handle('auth:failed',()=>confirmLogin?.(false));
  handle('auth:select',async(_event,uid:unknown)=>{
    if(selected || (uid!==null && (typeof uid!=='string'|| !uid || uid.length>128))) throw Error('Invalid profile');
    selected=true;
    const root=app.getPath('userData');
    const separate=uid===null && existsSync(join(root,'separate-guest.flag'));
    if(profile===uid && worker){confirmLogin?.(!!uid);return separate;}
    const directory=uid===null?(separate?join(root,'guest'):root):join(root,'accounts',createHash('sha256').update(uid).digest('hex'));
    mkdirSync(directory,{recursive:true});
    if(worker){
      const old=worker;
      await request({op:'drawing-instruments'}).catch(()=>{});
      await old.terminate();
    }
    alertService?.dispose();
    alertService=undefined;
    profile=uid;
    startWorker(directory);
    confirmLogin?.(!!uid);
    try {alertService=startAlerts(window,directory);}
    catch {console.error('Alert service unavailable');}
    return separate;
  });
  handle('alerts:run',async(_event,c)=>{
      const service=alertService;
      if(!service)throw Error('Alert service unavailable');
      if(c.op==='save'&&c.input?.target){
        const target=c.input.target;
        const rows=await request({op:'drawings',instrument:c.input.instrument}) as Drawing[];
        const drawing=rows.find(d=>d.id===target.id);
        if(!drawing)throw Error('Рисунок удалён или ещё не сохранён.');
        c.input.target=drawingTarget(drawing,target.spec);
      }
      return service.run(c);
    });

  let watchesClose = false;
  let closeRequested = false;
  let closeApproved = false;
  let switching=false;
  let finishSwitch:((saved:boolean)=>void)|undefined;
  handle('auth:reload',()=>{
    if(closeRequested || switching)throw Error('Save already pending');
    if(!watchesClose){contents.reload();return;}
    switching=closeRequested=true;
    return new Promise<void>((resolve,reject)=>{
      finishSwitch=saved=>saved?resolve():reject(Error('Drawing save failed'));
      contents.send('drawing-close:request');
    });
  });
  handle('drawing-close:watch', event => {
    if (event.sender === contents) watchesClose = true;
  });
  handle('drawing-close:respond', (event, allowClose: unknown) => {
    if (event.sender !== contents || !closeRequested || typeof allowClose !== 'boolean') return;
    closeRequested = false;
    if(switching){
      switching=false;
      if(allowClose)contents.reload();
      finishSwitch?.(allowClose);finishSwitch=undefined;
      return;
    }
    if (allowClose) {
      closeApproved = true;
      setImmediate(() => { if (!window.isDestroyed()) window.close(); });
    }
  });
  window.on('close', event => {
    if (event.defaultPrevented || !watchesClose || closeApproved || contents.isCrashed()) return;
    event.preventDefault();
    if (!closeRequested) {
      closeRequested = true;
      contents.send('drawing-close:request');
    }
  });
  const disconnect = () => { void stopLive(contents)?.catch(() => undefined); };
  contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) {
      selected=switching=watchesClose=closeRequested=false;
      disconnect();
    }
  });
  contents.on('render-process-gone', disconnect);
  contents.on('destroyed', disconnect);
  if (!smokeMode) window.once('ready-to-show', () => window.show());
  void window.loadURL(indexUrl);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  app.whenReady().then(() => {
    session.defaultSession.protocol.handle('analogue', request => {
      const url = new URL(request.url);
      const asset = url.host === 'workspace' && request.method === 'GET' ? assets.get(url.pathname) : undefined;
      return asset ? net.fetch(pathToFileURL(join(__dirname, asset)).href) : new Response(null, { status: 404 });
    });
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);

    handle('chart:image', async (_event, action: ImageAction, symbol: string, png: Uint8Array) => {
      checkImage(action, symbol, png);
      if (action === 'copy') {
        const image = new ClipboardItem({'image/png': new Blob([Uint8Array.from(png)],{type:'image/png'})});
        await clipboard.write([image]);
        return '';
      }
      const directory = app.getPath(process.env.ANALOGUE_SMOKE_MODE === '1' ? 'userData' : 'downloads');
      return saveChart(directory, symbol, png);
    });
    handle('market:cancel-loads', (_event,slot:number)=>request({op:'cancel-loads',slot}));
    handle('market:bars', (_event, data: PageRequest,slot?:number) => request({ op: 'bars', slot,request: data }));
    handle('market:refresh', (_event, data: Series,slot?:number) => request({ op: 'refresh', slot,request: data }));
    handle('market:live-start', async (event, id: number, data: Series, last?: number, slot = 0) => {
      if (!Number.isSafeInteger(id) || id < 1 || !Number.isInteger(slot) || slot < 0 || slot > 16)
        throw new Error('Invalid live candle subscription.');
      const previous = liveOwners.get(slot);
      const owner = { sender: event.sender, clientId: id, workerId: ++nextLiveId };
      liveOwners.set(slot,owner);
      try { await request({ op:'live-start', id:owner.workerId, request:data, last, slot }); }
      catch (error) {
        if (liveOwners.get(slot) === owner) {
          liveOwners.delete(slot);
          if (previous) await request({ op:'live-stop', id:previous.workerId }).catch(() => undefined);
        }
        throw error;
      }
    });
    handle('market:live-stop', (event, id: number) => stopLive(event.sender, id));
    handle('market:catalog', () => request({ op: 'catalog' }));
    handle('market:spot-catalog', (_event, source: SpotSource) => request({op:'spot-catalog',source}));
    handle('market:quotes', (_event, symbols?: SymbolName[], source?: Source) => request({ op: 'quotes', symbols, source }));
    handle('market:backfill', (_event, data: Series) => request({ op: 'backfill', request: data }));
    const account = desktopSync(app.getPath('userData'),process.env.MARKET_LENS_SYNC_ORIGIN);
    handle('account:enabled',()=>Boolean(account));
    handle('account:profile',()=>account?.profile());
    handle('account:login',()=>account?.openLogin());
    handle('account:claim',(_event, code:string)=>account?.claim?.(code));
    handle('account:download',(_event, id:string)=>account?.download(id));
    handle('account:upload',(_event, id:string, snapshot:SyncSnapshot)=>account?.upload(id,snapshot));
    handle('account:logout',()=>account?.logout());
    handle('market:drawings', (_event, instrument: Instrument) => request({ op: 'drawings', instrument }));
    handle('market:drawing-instruments', () => request({ op: 'drawing-instruments' }));
    async function commit(instrument:Instrument,batch:DrawingBatch) {
      await request({op:'apply-drawings',instrument,batch});
      alertService?.updateDrawings(instrument,batch);
    }
    handle('market:save', (_event, instrument: Instrument, drawing: Drawing) => commit(instrument,{upserts:[drawing],removals:[]}));
    handle('market:remove', (_event, instrument: Instrument, id: string) => commit(instrument,{upserts:[],removals:[id]}));
    handle('market:apply-drawings', (_event, instrument: Instrument, batch: DrawingBatch) => commit(instrument,batch));
    handle('market:import', async (event, data: Series) => {
      const owner = BrowserWindow.fromWebContents(event.sender);
      if (!owner) return null;
      const fixture = process.env.ANALOGUE_SMOKE_MODE === '1' ? process.env.ANALOGUE_SMOKE_CSV : undefined;
      if (fixture) return request({ op: 'import', request: data, filename: fixture });
      const result = await dialog.showOpenDialog(owner, {
          title: `${translate('Импорт свечей')} · ${data.instrument.split(':')[1]} · ${formatInterval(data.interval,appLanguage)}`,
        buttonLabel: 'Импортировать',
        properties: ['openFile'], filters: [{ name: 'Файлы CSV', extensions: ['csv'] }]
      });
      if (result.canceled) return null;
      return request({ op: 'import', request: data, filename: result.filePaths[0] });
    });
    startWindow();
  }).catch(error => {
    dialog.showErrorBox('Не удалось запустить TradingSketch', marketError((error as Error).message));
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
}
