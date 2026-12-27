import { openBrowserStore } from './browser-store.ts';
import { createMarketEngine, type MarketRequest } from './market-engine.ts';

// Dedicated worker. No Electron preload, Node file paths or DOM access.
const send = (payload: unknown) => self.postMessage(payload);
const browserFetch:typeof fetch=async (input,init)=>{
  try { return await fetch(input,init); }
  catch(error) {
    if (!(error instanceof TypeError) || init?.signal?.aborted || navigator.onLine===false ||
        input instanceof Request || (init?.method??'GET')!=='GET') throw error;
    const url=new URL(input);
    if (url.protocol!=='https:') throw error;
    return fetch('/api/market/'+url.host+url.pathname+url.search,{signal:init?.signal,credentials:'omit'});
  }
};
const profile=new URL(self.location.href).searchParams.get('profile');
const engine = openBrowserStore(profile?'tradingsketch:'+profile:undefined).then(store =>
  createMarketEngine(store, live => send({ live }),browserFetch)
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
