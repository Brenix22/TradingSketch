import { openBrowserStore } from './browser-store.ts';
import { createMarketEngine, type MarketRequest } from './market-engine.ts';

// Dedicated worker. No Electron preload, Node file paths or DOM access.
const send = (payload: unknown) => self.postMessage(payload);
const preferredUntil=new Map<string,number>();
const browserFetch:typeof fetch=async (input,init)=>{
  if(input instanceof URL && (init?.method??'GET')==='GET' && (
      input.origin==='https://data-api.binance.vision' && input.pathname==='/api/v3/klines' ||
      input.origin==='https://api.bybit.com' && input.pathname==='/v5/market/kline')){
    const backup=new URL(input);
    backup.hostname=input.hostname==='api.bybit.com'?'api.bytick.com':'api.binance.com';
    const preferBackup=Date.now()<(preferredUntil.get(input.host)??0);
    const first=preferBackup?backup:input;
    const second=preferBackup?input:backup;
    const timeout=AbortSignal.timeout(4000);
    const signal=init?.signal?AbortSignal.any([init.signal,timeout]):timeout;
    try {
      const response=await fetch(first,{...init,signal,credentials:'omit'});
      // Respect explicit access denials and rate limits on either endpoint.
      if(response.status<500) return response;
      void response.body?.cancel().catch(()=>{});
    }catch(error){
      if(init?.signal?.aborted || navigator.onLine===false) throw error;
    }
    const response=await fetch(second,{...init,credentials:'omit'});
    if(response.ok) preferredUntil.set(input.host,preferBackup?0:Date.now()+300000);
    return response;
  }
  try { return await fetch(input,init); }
  catch(error) {
    if (!(error instanceof TypeError) || init?.signal?.aborted || navigator.onLine===false ||
        input instanceof Request || (init?.method??'GET')!=='GET') throw error;
    const url=new URL(input);
    if (url.protocol!=='https:') throw error;
    // Static Firebase Hosting has no market proxy. A 404 here masks a retryable network failure.
    if (/\.(web\.app|firebaseapp\.com)$/.test(self.location.hostname)) throw error;
    return fetch('/api/market/'+url.host+url.pathname+url.search,{signal:init?.signal,credentials:'omit'});
  }
};
const profile=new URL(self.location.href).searchParams.get('profile');
const engine = openBrowserStore(profile?'tradingsketch:'+profile:undefined).then(store =>
  createMarketEngine(store, live => send({ live }),browserFetch,true)
);
void engine.catch(error => send({ fatal: String(error) }));

self.addEventListener('message', async ({data}: MessageEvent<{id:number; message:MarketRequest}>) => {
  const {id, message} = data;
  try {
    const service = await engine;
    const result = await service.request(message);
    send({id, result});
  } catch (error) {
    send({id, error: error instanceof Error ? error.message : String(error)});
  }
});
