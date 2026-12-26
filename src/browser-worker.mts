import { openBrowserStore } from './browser-store.ts';
import { createMarketEngine, type MarketRequest } from './market-engine.ts';

// Dedicated worker. No Electron preload, Node file paths or DOM access.
const send = (payload: unknown) => self.postMessage(payload);
const engine = openBrowserStore().then(store =>
  createMarketEngine(store, live => send({ live }))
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
