import { readFile, stat } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { MarketStore } from './data.ts';
import { createMarketEngine, type MarketRequest } from './market-engine.ts';
import type { Series } from './model.ts';

export type WorkerRequest = Exclude<MarketRequest,{op:'import'}> |
  { op:'import'; request:Series; filename:string };

const engine = createMarketEngine(new MarketStore(workerData as string),
  live => parentPort!.postMessage({live}));

parentPort!.on('message', async ({ id, message }: { id: number; message: WorkerRequest }) => {
  try {
    const { request } = await engine;
    const result = await request(message.op === 'import' ? {
      op:'import', request:message.request,
      file:{ size:(await stat(message.filename)).size, text:()=>readFile(message.filename,'utf8') }
    } : message);
    parentPort!.postMessage({ id, result });
  } catch (error) {
    parentPort!.postMessage({ id, error: (error as Error).message });
  }
});
