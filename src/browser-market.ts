import { browserPlatform, type BrowserServices } from './browser-platform.ts';
import type { LiveCandleEvent } from './model.ts';
import type { MarketRequest } from './market-engine.ts';
import type { AlertAPI } from './alerts.ts';

type Reply = { id:number; result?:unknown; error?:string } | { live:LiveCandleEvent } | { fatal:string };

export function connectBrowserMarket(worker:Worker) {
  let next = 0;
  let closed: Error | undefined;
  const listeners = new Set<(event:LiveCandleEvent)=>void>();
  const pending = new Map<number, { resolve(value:unknown):void; reject(error:Error):void }>();
  const subscriptions = new Map<number,number>();

  function dispose(reason = new Error('Сеанс графика завершён.')) {
    if (closed) return;
    closed = reason;
    worker.terminate();
    for (const waiter of pending.values()) waiter.reject(reason);
    pending.clear();
    for (const id of subscriptions.values())
      for (const listener of listeners) listener({id,state:'reconnecting',error:reason.message});
    subscriptions.clear();
    listeners.clear();
  }

  worker.onerror = event => dispose(new Error(event.message || 'Ошибка рабочего процесса графика.'));
  worker.onmessageerror = () => dispose(new Error('Ошибка обмена данными с графиком.'));
  worker.onmessage = ({data}:MessageEvent<Reply>) => {
    if ('fatal' in data) return dispose(new Error(data.fatal));
    if ('live' in data) {
      if ([...subscriptions.values()].includes(data.live.id))
        for (const listener of listeners) listener(data.live);
      return;
    }
    const waiter = pending.get(data.id);
    if (!waiter) return;
    pending.delete(data.id);
    if (data.error !== undefined) waiter.reject(new Error(data.error));
    else waiter.resolve(data.result);
  };

  function send<T>(message:MarketRequest):Promise<T> {
    if (closed) return Promise.reject(closed);
    return new Promise((resolve,reject) => {
      const id = ++next;
      pending.set(id,{resolve: value=>resolve(value as T),reject});
      try { worker.postMessage({id,message}); }
      catch (error) { pending.delete(id); reject(error); }
    });
  }

  const services: Omit<BrowserServices,'priceAlerts'> = {
    data: {
      bars:(request,slot)=>send({op:'bars',request,slot}),
      refresh:(request,slot)=>send({op:'refresh',request,slot}),
      cancelLoads:slot=>send({op:'cancel-loads',slot}),
      async startLive(id,request,last,slot=0) {
        subscriptions.set(slot,id);
        try { await send({op:'live-start',id,request,last,slot}); }
        catch (error) {
          if (subscriptions.get(slot)===id) subscriptions.delete(slot);
          throw error;
        }
      },
      stopLive(id) {
        for(const [slot,current] of subscriptions) if(current===id) subscriptions.delete(slot);
        return send({op:'live-stop',id});
      },
      onLive(listener) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      catalog:()=>send({op:'catalog'}),
      spotCatalog:source=>send({op:'spot-catalog',source}),
      quotes:(symbols,source)=>send({op:'quotes',symbols,source}),
      backfill:request=>send({op:'backfill',request})
    },
    drawings: {
      drawings:instrument=>send({op:'drawings',instrument}),
      drawingInstruments:()=>send({op:'drawing-instruments'}),
      saveDrawing:(instrument,drawing)=>send({op:'save',instrument,drawing}),
      removeDrawing:(instrument,id)=>send({op:'remove',instrument,id}),
      applyDrawings:(instrument,batch)=>send({op:'apply-drawings',instrument,batch})
    },
    importFile:(request,file)=>send({op:'import',request,file})
  };
  return { services, dispose };
}

export { connectWebSync } from './sync-client.ts';

export function createBrowserPlatform(workerUrl:string | URL, priceAlerts:AlertAPI, accountSync?: import('./platform.ts').ChartPlatform['accountSync']) {
  const { services, dispose } = connectBrowserMarket(new Worker(workerUrl,{type:'module'}));
  return { platform: { ...browserPlatform({...services,priceAlerts}), accountSync }, dispose };
}
