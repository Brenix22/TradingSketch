import type {MarketDataApi, Page, PageRequest} from './model.ts';

export const retryDelay=(attempt:number)=>[1000,3000,5000,10000,20000][attempt]??30000;
function temporary(message:string) {
  return /unreachable|соединение недоступно|лимит запросов|rate limit|HTTP (408|418|429|5\d\d)|timed out|timeout|fetch failed/i.test(message);
}

// Keep the original loader callback and viewport alive during an outage.
// Never replace a populated chart with a second initial page.
export function chartRequests(api:Pick<MarketDataApi,'bars'|'cancelLoads'>,slot:number) {
  let owner=new AbortController();
  function cancel() {
    owner.abort();
    owner=new AbortController();
    void api.cancelLoads(slot).catch(()=>{});
  }
  async function load(request:PageRequest,report?:(error:string)=>void,maxRetries=Infinity):Promise<Page> {
    const {signal}=owner;
    for(let attempt=0;;attempt++) {
      const page=await api.bars(request,slot);
      signal.throwIfAborted();
      if (page.bars.length || !page.error || !temporary(page.error) || attempt>=maxRetries) return page;
      report?.(page.error);
      await new Promise<void>((resolve,reject)=>{
        const timer=setTimeout(wake,retryDelay(attempt));
        function cleanup(){
          clearTimeout(timer);
          signal.removeEventListener('abort',stop);
          if(typeof window!=='undefined'){
            window.removeEventListener('online',wake);
            document.removeEventListener('visibilitychange',visible);
          }
        }
        function wake(){cleanup();resolve();}
        function visible(){if(!document.hidden)wake();}
        function stop(){cleanup();reject(signal.reason);}
        if(typeof window!=='undefined' && !/429|418|rate limit|лимит запросов/i.test(page.error??'')){
          window.addEventListener('online',wake);
          document.addEventListener('visibilitychange',visible);
        }
        signal.addEventListener('abort',stop,{once:true});
      });
    }
  }
  return {cancel,load};
}

export function spotPolling(refresh:()=>Promise<void>,failure:(reason:unknown)=>void, offline=false) {
  let paused=false, busy=false, attempt=offline?1:0;
  let timer=setTimeout(poll,offline?retryDelay(0):10000);
  async function poll() {
    if (paused || busy) return;
    clearTimeout(timer);
    busy=true;
    let delay=10000;
    try { await refresh(); attempt=0; }
    catch (error) {
      delay=retryDelay(attempt++);
      if (!paused) failure(error);
    } finally {
      busy=false;
      if (!paused) timer=setTimeout(poll,delay);
    }
  }
  return {poll,stop(){paused=true;clearTimeout(timer);}};
}
