import {dailyCandleQuote,dailySessionStart,type Quote,type SymbolName,type Source} from './model.ts';

// Request snapshots, rather than continuously streaming every tick of a large watchlist.
export function priceSocket(endpoint:string,connect=(url:string)=>new WebSocket(url)) {
  let socket:WebSocket|undefined, id=0, retryAt=0;
  let idle:ReturnType<typeof setTimeout>|undefined;
  const pending=new Map<number,{symbol:string;done:(value?:number)=>void}>();
  function close(delay:number) {
    retryAt=Date.now()+delay;
    const old=socket;
    socket=undefined;
    clearTimeout(idle);
    for(const entry of pending.values()) entry.done();
    old?.close();
  }
  function send(ws:WebSocket,key:number,symbol:string) {
    ws.send(JSON.stringify({id:key,method:'ticker.price',params:{symbol},returnRateLimits:false}));
  }
  function open() {
    const ws=socket=connect(endpoint);
    ws.onopen=()=>{
      if(socket!==ws) return;
      for(const [key,item] of pending) send(ws,key,item.symbol);
    };
    ws.onclose=ws.onerror=()=>{if(socket===ws) close(60000);};
    ws.onmessage=event=>{
      if(socket!==ws) return;
      try {
        const {id,status,result,error}=JSON.parse(event.data);
        if(status===429||status===418) {
          close(Math.max(60000,(Number(error?.data?.retryAfter)||0)-Date.now()));
          return;
        }
        const item=pending.get(id);
        if(!item) return;
        const price=Number(result?.price);
        item.done(status===200 && result?.symbol===item.symbol && Number.isFinite(price) && price>0 ? price:undefined);
      } catch { close(60000); }
    };
    return ws;
  }
  return (symbol:string):Promise<number|undefined>=>{
    if(Date.now()<retryAt) return Promise.resolve(undefined);
    clearTimeout(idle);
    idle=setTimeout(()=>close(0),75000);
    idle.unref?.();
    return new Promise(resolve=>{
      const key=++id;
      const timer=setTimeout(()=>close(60000),3500);
      pending.set(key,{symbol,done(value){clearTimeout(timer);pending.delete(key);resolve(value);}});
      try {
        const ws=socket??open();
        if(ws.readyState===1) send(ws,key,symbol);
      } catch {close(60000);}
    });
  };
}

export function watchPrices(
  futures=priceSocket('wss://ws-fapi.binance.com/ws-fapi/v1'),
  spot=priceSocket('wss://ws-api.binance.com/ws-api/v3')
) {
  const opening=new Map<string,number>();
  const charts=new Map<string,{price:number;at:number}>();
  let day=dailySessionStart();
  function today(){
    if(day!==dailySessionStart()){
      day=dailySessionStart();
      opening.clear();
      charts.clear();
    }
    return day;
  }
  function observe(source:Source,symbol:SymbolName,price:number,open?:number) {
    today();
    const key=source+':'+symbol;
    if(open!==undefined) opening.set(key,open);
    charts.set(key,{price,at:Date.now()});
  }
  async function quotes(source:Source,symbols:readonly SymbolName[],
    daily:(symbol:SymbolName,start:number)=>Promise<{open:number;close:number;timestamp:number}|undefined>) {
    const timestamp=today();
    const output:Quote[]=[];
    const unique=[...new Set(symbols)];
    let error:unknown;
    for(let i=0;i<unique.length;i+=8){
      if(timestamp!==today()) break;
      const batch=await Promise.all(unique.slice(i,i+8).map(async symbol=>{
        try {
          const key=source+':'+symbol;
          let open=opening.get(key);
          const fresh=()=>{
            const current=charts.get(key);
            return current && Date.now()-current.at<15000 ? current.price:undefined;
          };
          let close=open===undefined ? undefined:fresh();
          if(open!==undefined && close===undefined && (source==='binance'||source==='binance-spot'))
            close=await (source==='binance'?futures:spot)(symbol);
          if(close===undefined || open===undefined){
            const bar=await daily(symbol,timestamp);
            if(!bar || bar.timestamp!==today() || timestamp!==day || !dailyCandleQuote(symbol,bar)) return;
            opening.set(key,open=bar.open);
            close=bar.close;
          }
          return dailyCandleQuote(symbol,{timestamp,open,close:fresh()??close});
        } catch(e){error=e;return;}
      }));
      for(const quote of batch) if(quote) output.push(quote);
    }
    if(!output.length && error) throw error;
    return timestamp===today()?output:[];
  }
  return {observe,quotes};
}
