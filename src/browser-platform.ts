import type { ChartPlatform } from './platform.ts';
import type { CsvApi, DrawingStoreApi, MarketDataApi, Series } from './model.ts';
import { checkImage, type ExportImage } from './chart-image.ts';
import { copyPrice } from './clipboard.ts';

export interface BrowserServices {
  data: MarketDataApi;
  drawings: DrawingStoreApi;
  priceAlerts: ChartPlatform['priceAlerts'];
  importFile(request: Series, file: File): ReturnType<CsvApi['importCsv']>;
}

export function selectCsv(): Promise<File | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv';
    input.oncancel = () => resolve(null);
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.onerror = () => reject(new Error('Не удалось открыть файл.'));
    input.click();
  });
}

export const exportPng: ExportImage = async (action, symbol, png) => {
  checkImage(action, symbol, png);
  const blob = new Blob([new Uint8Array(png)], { type: 'image/png' });
  if (action === 'copy') {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined')
      throw new Error('Буфер обмена недоступен.');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return '';
  }
  const link = document.createElement('a');
  link.download = (symbol.replace(/[^a-z0-9._-]/gi, '_') || 'chart') + '-' + Date.now() + '.png';
  link.href = URL.createObjectURL(blob);
  try { link.click(); }
  finally { setTimeout(() => URL.revokeObjectURL(link.href), 30000); }
  return link.download;
};

// A browser can warn on navigation, but cannot await an asynchronous close handshake.
export function protectBrowserWrite(target: EventTarget): () => void {
  const warn = (event: Event) => {
    event.preventDefault();
    if ('returnValue' in event) event.returnValue = false;
  };
  target.addEventListener('beforeunload', warn);
  return () => target.removeEventListener('beforeunload', warn);
}

export function browserPlatform(services: BrowserServices, choose = selectCsv): ChartPlatform {
  const { data, drawings, priceAlerts } = services;
  return {
    priceAlerts, copyPrice, exportImage: exportPng,
    drawingClose: { protectWrite: () => protectBrowserWrite(window) },
    market: {
      streamsSpot: true,
      cancelLoads: slot => data.cancelLoads(slot),
      bars: (...args) => data.bars(...args),
      refresh: (...args) => data.refresh(...args),
      startLive: (...args) => data.startLive(...args),
      stopLive: id => data.stopLive(id),
      onLive: listener => data.onLive(listener),
      catalog: () => data.catalog(),
      spotCatalog: source => data.spotCatalog(source),
      quotes: (...args) => data.quotes(...args),
      backfill: request => data.backfill(request),
      drawings: instrument => drawings.drawings(instrument),
      drawingInstruments: drawings?.drawingInstruments ? () => drawings.drawingInstruments!() : undefined,
      saveDrawing: (...args) => drawings.saveDrawing(...args),
      removeDrawing: (...args) => drawings.removeDrawing(...args),
      applyDrawings: (...args) => drawings.applyDrawings(...args),
      async importCsv(request) {
        const file = await choose();
        return file ? services.importFile(request, file) : null;
      }
    }
  };
}
