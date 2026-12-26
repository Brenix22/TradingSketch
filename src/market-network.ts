import { AsyncLocalStorage } from 'node:async_hooks';
import {requestQueue, type Client} from './request-queue.ts';

export function marketNetwork(transport:typeof fetch = fetch) {
  const context = new AsyncLocalStorage<Client>();
  const client = requestQueue(transport);
  const get:typeof fetch = input => client(context.getStore() ?? {priority:0})(input);
  return {get, withClient:<T>(client:Client,fn:()=>T)=>context.run(client,fn)};
}
