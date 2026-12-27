import type { MarketRepository } from './market-repository.ts';
import { drawingRecord } from './drawing-record.ts';
import {
  isContractInfo, isSpotMarket, isInterval, type ContractInfo, type SpotMarket, type SpotSource,
  type CandleKey, type Interval, type Bar, type Instrument, type Drawing, type DrawingBatch, type Backfill
} from './model.ts';

const version = 2;
const seriesRange = (key:string) => IDBKeyRange.bound([key],[key,[]]);

export function openBrowserStore(name = 'market-lens', factory = indexedDB): Promise<BrowserStore> {
  return new Promise((resolve,reject) => {
    const opening = factory.open(name,version);
    let blocked = false;
    opening.onblocked = () => {
      blocked = true;
      reject(Error('Закройте другие вкладки TradingSketch и повторите обновление.'));
    };
    opening.onerror = () => reject(opening.error);
    opening.onupgradeneeded = ({oldVersion}) => {
      if (blocked) { opening.transaction!.abort(); return; }
      const db = opening.result;
      // Add stores in the upgrade transaction. Never clear a profile on failure.
      if (oldVersion < 1) {
        db.createObjectStore('drawings');
        db.createObjectStore('bars');
      }
      if (oldVersion < 2) {
        db.createObjectStore('catalogs');
        db.createObjectStore('history');
        db.createObjectStore('intervals');
        const intervals = opening.transaction!.objectStore('intervals');
        const keys = opening.transaction!.objectStore('bars').openKeyCursor();
        keys.onsuccess = () => {
          const cursor = keys.result;
          if (!cursor) return;
          const [instrument,interval] = cursor.key as string[];
          intervals.put(interval,[instrument,interval]);
          cursor.continue([instrument,interval,[]]);
        };
      }
    };
    opening.onsuccess = () => {
      const db = opening.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(new BrowserStore(db));
    };
  });
}

export class BrowserStore implements MarketRepository {
  private readonly db: IDBDatabase;
  constructor(db: IDBDatabase) { this.db = db; }
  close() { this.db.close(); }

  private read<T>(name:string, query:(store:IDBObjectStore)=>IDBRequest<T>): Promise<T> {
    return new Promise((resolve,reject) => {
      const transaction = this.db.transaction(name);
      const request = query(transaction.objectStore(name));
      transaction.onabort = () => reject(transaction.error);
      transaction.oncomplete = () => resolve(request.result);
    });
  }

  private write(names:string[], run:(transaction:IDBTransaction)=>void): Promise<void> {
    return new Promise((resolve,reject) => {
      const transaction = this.db.transaction(names,'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? Error('Запись отменена.'));
      try { run(transaction); }
      catch (error) { transaction.abort(); reject(error); }
    });
  }

  private async catalog<T>(key:string, activeOnly:boolean, valid:(row:unknown)=>row is T) {
    const data = await this.read('catalogs',s=>s.get(key));
    return (activeOnly ? data?.active : data?.all)?.filter(valid) as T[] | undefined ?? [];
  }
  private replaceCatalog<T>(key:string, items:readonly T[], id:(item:T)=>string) {
    return this.write(['catalogs'], tx => {
      const store = tx.objectStore('catalogs');
      const prior = store.get(key);
      prior.onsuccess = () => {
        // Retired markets stay resolvable for drawings and previous tabs.
        const all = new Map<string,T>();
        for (const item of prior.result?.all ?? []) all.set(id(item),item);
        for (const item of items) all.set(id(item),item);
        store.put({active:items,all:[...all.values()]},key);
      };
    });
  }
  contracts(activeOnly=false) { return this.catalog('binance',activeOnly,isContractInfo); }
  putContracts(items:readonly ContractInfo[]) { return this.replaceCatalog('binance',items,x=>x.symbol); }
  spotMarkets(source:SpotSource,activeOnly=false) { return this.catalog(source,activeOnly,isSpotMarket); }
  putSpotMarkets(source:SpotSource,items:readonly SpotMarket[]) { return this.replaceCatalog(source,items,x=>x.instrument); }

  putBars(key:CandleKey, interval:Interval, bars:readonly Bar[]) {
    if (!bars.length) return Promise.resolve();
    return this.write(['bars','intervals'], tx => {
      const store = tx.objectStore('bars');
      for (const bar of bars) store.put(bar,[key,interval,bar.timestamp]);
      tx.objectStore('intervals').put(interval,[key,interval]);
    });
  }
  async storedIntervals(key:CandleKey) {
    return (await this.read('intervals',s=>s.getAll(seriesRange(key)))).filter(isInterval);
  }
  bars(key:CandleKey, interval:Interval, limit?:number, before=Number.MAX_SAFE_INTEGER):Promise<Bar[]> {
    const range = IDBKeyRange.bound([key,interval],[key,interval,before],false,true);
    if (limit === undefined) return this.read('bars',s=>s.getAll(range));
    return new Promise((resolve,reject) => {
      const tx = this.db.transaction('bars');
      const rows:Bar[] = [];
      const request = tx.objectStore('bars').openCursor(range,'prev');
      request.onsuccess = () => {
        const c = request.result;
        if (!c || rows.length >= limit) return;
        rows.push(c.value);
        if (rows.length < limit) c.continue();
      };
      tx.oncomplete = () => resolve(rows.reverse());
      tx.onabort = () => reject(tx.error);
    });
  }
  historyProgress(key:CandleKey, interval:Interval):Promise<Backfill|undefined> {
    return this.read('history',s=>s.get([key,interval]));
  }
  saveHistoryProgress(key:CandleKey, interval:Interval, before:number, done:boolean) {
    return this.write(['history'],tx=>tx.objectStore('history').put({before,done},[key,interval]));
  }
  async drawings(instrument:Instrument):Promise<Drawing[]> {
    const records = await this.read('drawings',s=>s.getAll(seriesRange(instrument)));
    return records.map(record=>JSON.parse(record));
  }
  async drawingInstruments():Promise<Instrument[]> {
    const keys = await this.read('drawings',s=>s.getAllKeys()) as [Instrument,string][];
    return [...new Set(keys.map(([instrument])=>instrument))];
  }
  saveDrawing(instrument:Instrument,drawing:Drawing) {
    return this.applyDrawings(instrument,{upserts:[drawing],removals:[]});
  }
  removeDrawing(instrument:Instrument,id:string) {
    return this.applyDrawings(instrument,{upserts:[],removals:[id]});
  }
  applyDrawings(instrument:Instrument,batch:DrawingBatch) {
    return this.write(['drawings'], tx => {
      const store = tx.objectStore('drawings');
      for(const id of batch.removals) store.delete([instrument,id]);
      for(const drawing of batch.upserts) store.put(drawingRecord(drawing),[instrument,drawing.id]);
    });
  }
}
