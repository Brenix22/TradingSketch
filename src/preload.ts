import { contextBridge, ipcRenderer } from 'electron';
import type { ExportImage } from './chart-image.ts';

const exportImage: ExportImage = (action, symbol, png) => ipcRenderer.invoke('chart:image', action, symbol, png);
contextBridge.exposeInMainWorld('exportImage', exportImage);
import type { AlertAPI } from './alerts.ts';

const alerts:AlertAPI={
  run:cmd=>ipcRenderer.invoke('alerts:run',cmd),
  audio:()=>ipcRenderer.invoke('alerts:run',{op:'audio'}),
  listen:fn=>{ipcRenderer.on('alerts:event',(_event,data)=>fn(data));}
};
contextBridge.exposeInMainWorld('priceAlerts',alerts);
import type { DrawingCloseApi, LiveCandleEvent, MarketApi } from './model.ts';

const market: MarketApi = {
  cancelLoads: slot => ipcRenderer.invoke('market:cancel-loads',slot),
  bars: (data,slot) => ipcRenderer.invoke('market:bars', data,slot),
  refresh: (data,slot) => ipcRenderer.invoke('market:refresh', data,slot),
  startLive: (id, data, last, slot) => ipcRenderer.invoke('market:live-start', id, data, last, slot),
  stopLive: id => ipcRenderer.invoke('market:live-stop', id),
  onLive: listener => {
    const receive = (_event: unknown, update: LiveCandleEvent) => listener(update);
    ipcRenderer.on('market:live', receive);
    return () => { ipcRenderer.removeListener('market:live', receive); };
  },
  catalog: () => ipcRenderer.invoke('market:catalog'),
  spotCatalog: source => ipcRenderer.invoke('market:spot-catalog', source),
  quotes: (symbols,source) => ipcRenderer.invoke('market:quotes', symbols, source),
  backfill: data => ipcRenderer.invoke('market:backfill', data),
  importCsv: data => ipcRenderer.invoke('market:import', data),
  drawings: instrument => ipcRenderer.invoke('market:drawings', instrument),
  saveDrawing: (instrument, drawing) => ipcRenderer.invoke('market:save', instrument, drawing),
  removeDrawing: (instrument, id) => ipcRenderer.invoke('market:remove', instrument, id),
  applyDrawings: (instrument, batch) => ipcRenderer.invoke('market:apply-drawings', instrument, batch)
};
contextBridge.exposeInMainWorld('market', market);

const drawingClose: DrawingCloseApi = {
  watch: onClose => {
    ipcRenderer.on('drawing-close:request', () => onClose());
    return ipcRenderer.invoke('drawing-close:watch');
  },
  respond: allowClose => ipcRenderer.invoke('drawing-close:respond', allowClose)
};
contextBridge.exposeInMainWorld('drawingClose', drawingClose);
