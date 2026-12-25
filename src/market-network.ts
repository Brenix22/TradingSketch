import { AsyncLocalStorage } from 'node:async_hooks';

type Client = { priority:number; signal?:AbortSignal };
type Job = {
  url:string; host:string; priority:number; started:boolean; controller:AbortController;
  clients:Set<(response?:Response,error?:unknown)=>void>;
};
type Lane = { running:number; background:number; queue:Job[] };

// Only public, credential-free exchange GETs use this queue. Never retain a completed response.
export function marketNetwork(transport:typeof fetch = fetch) {
  const context = new AsyncLocalStorage<Client>();
  const pending = new Map<string,Job>();
  const lanes = new Map<string,Lane>();
  const paused = new Map<string,number>();
  const backgroundPause = new Map<string,number>();
  function pump(host:string) {
    const lane=lanes.get(host)!;
    lane.queue.sort((a,b)=>a.priority-b.priority);
    while (lane.running<4 && lane.queue.length) {
      const job=lane.queue[0];
      const background=job.priority>=2;
      if (background && lane.background>=2) break;
      lane.queue.shift();
      if (!job.clients.size) continue;
      job.started=true;
      lane.running++;
      if (background) lane.background++;
      void run(job).finally(()=>{
        lane.running--;
        if (background) lane.background--;
        pump(host);
      });
    }
  }
  async function run(job:Job) {
    try {
      if ((paused.get(job.host)??0)>Date.now()) throw Error('Rate limited');
      if(job.priority>=2 && (backgroundPause.get(job.host)??0)>Date.now()) throw Error('Background requests suspended');
      // The timeout starts when the request actually reaches the network.
      const signal=AbortSignal.any([job.controller.signal,AbortSignal.timeout(8000)]);
      const response=await transport(new URL(job.url),{signal,redirect:'error'}).catch(error=>{
        // On network loss, don't spend an entire timeout for every watchlist row.
        if (!job.controller.signal.aborted) backgroundPause.set(job.host,Date.now()+5000);
        throw error;
      });
      backgroundPause.delete(job.host);
      if (response.status===429 || response.status===418) {
        const value=response.headers.get('Retry-After');
        const until=Number(value)>0 ? Date.now()+Number(value)*1000 : Date.parse(value??'');
        paused.set(job.host,Math.max(paused.get(job.host)??0,until>Date.now()?until:Date.now()+60000));
      }
      const bytes=response.body ? await response.arrayBuffer() : null;
      for (const resolve of job.clients) resolve(new Response(bytes,{status:response.status,headers:response.headers}));
    } catch (e) {
      for (const resolve of job.clients) resolve(undefined,e);
    } finally {
      if (pending.get(job.url)===job) pending.delete(job.url);
    }
  }
  const get:typeof fetch = async input=>{
    const {priority,signal}=context.getStore()??{priority:0};
    signal?.throwIfAborted();
    const url=String(input), host=new URL(url).origin;
    const lane=lanes.get(host)??{running:0,background:0,queue:[] as Job[]};
    lanes.set(host,lane);
    let entry=pending.get(url);
    if (!entry) {
      entry={url,host,priority,started:false,clients:new Set(),controller:new AbortController()};
      pending.set(url,entry);
      lane.queue.push(entry);
    }
    const job=entry;
    job.priority=Math.min(priority,job.priority);
    return new Promise<Response>((resolve,reject)=>{
      function finish(response?:Response,error?:unknown) {
        signal?.removeEventListener('abort',cancel);
        job.clients.delete(finish);
        if (response) resolve(response);
        else reject(error);
      }
      function cancel() {
        finish(undefined,signal?.reason);
        if (job.clients.size) return;
        pending.delete(url);
        if (job.started) job.controller.abort();
        else lane.queue.splice(lane.queue.indexOf(job),1);
      }
      job.clients.add(finish);
      signal?.addEventListener('abort',cancel,{once:true});
      pump(host);
    });
  };
  return {get, withClient:<T>(client:Client,fn:()=>T)=>context.run(client,fn)};
}
