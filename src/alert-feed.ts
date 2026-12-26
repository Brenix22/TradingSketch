import { translate as uiText } from './i18n.ts';
import { bucketStart, shiftBucket, isSpotSource, type Source, type SymbolName, type Interval } from './model.ts';
import { binanceBars } from './binance.ts';
import { spotBars } from './spot-markets.ts';
import type { Tick } from './alerts.ts';

export function tradeFeed(source:Source,symbol:SymbolName) {
  const lower=symbol.toLowerCase(), pair=symbol.slice(0,-4)+'-USDT';
  switch(source) {
    case 'binance': return {url:'wss://fstream.binance.com/market/ws/'+lower+'@aggTrade'};
    case 'binance-spot': return {url:'wss://data-stream.binance.vision/ws/'+lower+'@trade'};
    case 'bybit-spot': return {url:'wss://stream.bybit.com/v5/public/spot', subscribe:{op:'subscribe',args:['publicTrade.'+symbol]}};
    case 'okx-spot': return {url:'wss://ws.okx.com:8443/ws/v5/public',subscribe:{op:'subscribe',args:[{channel:'trades',instId:pair}]}};
    default: throw Error(uiText('Нет потока сделок'));
  }
}

export function parseTrades(source:Source,symbol:SymbolName,raw:string,now:number):Tick[] {
  const result:Tick[]=[];
  const add=(price:unknown,time:unknown,id:unknown)=>{
    const p=Number(price), t=Number(time);
    if (typeof price==='string' && Number.isFinite(p) && p>0 && Number.isSafeInteger(t)
        && t>=now-60000 && t<=now+5000 && (typeof id==='string'||Number.isSafeInteger(id)))
      result.push({price:p,time:t,sequence:String(id)});
  };
  try {
    const m=JSON.parse(raw);
    if (source==='binance' && m.e==='aggTrade' && m.s===symbol) add(m.p,m.T,m.a);
    if (source==='binance-spot' && m.e==='trade' && m.s===symbol) add(m.p,m.T,m.t);
    if (source==='bybit-spot' && m.topic==='publicTrade.'+symbol)
      for (const row of m.data) if (row.s===symbol) add(row.p,row.T,row.i);
    if (source==='okx-spot' && m.arg?.channel==='trades')
      for (const row of m.data) if (row.instId===symbol.slice(0,-4)+'-USDT') add(row.px,row.ts,row.tradeId);
  } catch { return []; }
  return result.sort((a,b)=>a.time-b.time);
}

export function monitor(key:string,emit:(t:Tick)=>void,state:(s:string)=>void) {
  const [source,symbol,interval]=key.split(':') as [Source,SymbolName,Interval?];
  let stopped=false, attempts=0, socket:WebSocket|undefined;
  let timer:NodeJS.Timeout;
  const retry=(fn:()=>void)=>{
    state(uiText('Нет данных · повтор'));
    timer=setTimeout(fn,Math.min(30000,1000*2**Math.min(5,attempts++))+Math.random()*500);
  };
  if (source==='demo'||source==='import') {
    state(uiText('Статичные данные'));
    return ()=>{};
  }
  // Request the last two completed candles, never an intrabar high or low.
  if (interval) {
    async function closed(period:Interval) {
      const end=bucketStart(Date.now()-2000,period);
      try {
        const query={limit:2,before:end};
        const bars=isSpotSource(source)?await spotBars(source,symbol,period,query):await binanceBars(symbol,period,query);
        if (stopped) return;
        const previous=shiftBucket(end,period,-1);
        if (!bars.some(b=>b.timestamp===previous)) throw Error(uiText('Нет закрытия'));
        for (const b of bars) {
          const time=shiftBucket(b.timestamp,period)-1;
          if (time>=end) continue;
          emit({price:b.close,time,sequence:String(time)});
        }
        attempts=0;
        state(uiText('По закрытию'));
        timer=setTimeout(()=>void closed(period),Math.min(2_000_000_000,Math.max(500,shiftBucket(end,period)+2000-Date.now())));
      } catch { if (!stopped) retry(()=>void closed(period)); }
    }
    void closed(interval);
  } else {
    const route=tradeFeed(source,symbol);
    const seen=new Set<string>();
    function connect() {
      if (stopped) return;
      let s:WebSocket;
      try { socket=s=new WebSocket(route.url); } catch { retry(connect); return; }
      let last=Date.now();
      function lost() {
        if (socket!==s || stopped) return;
        socket=undefined;
        clearInterval(timer);
        s.close();
        retry(connect);
      }
      timer=setInterval(()=>{
        if (Date.now()-last>45000) return lost();
        if (s.readyState===WebSocket.OPEN && route.subscribe)
          s.send(source==='okx-spot'?'ping':'{"op":"ping"}');
      },15000);
      s.onopen=()=>{
        if (s!==socket||stopped) return;
        if (route.subscribe) s.send(JSON.stringify(route.subscribe));
        state(uiText('Ожидание сделок'));
      };
      s.onerror=s.onclose=lost;
      s.onmessage=e=>{
        if (s!==socket||stopped||typeof e.data!=='string') return;
        for (const t of parseTrades(source,symbol,e.data,Date.now())) {
          if (seen.has(t.sequence)) continue;
          last=Date.now();
          attempts=0;
          state(uiText('В сети'));
          emit(t);
          seen.add(t.sequence);
          if (seen.size>4096) seen.delete(seen.values().next().value!);
        }
      };
    }
    connect();
  }
  return ()=>{stopped=true; clearTimeout(timer); socket?.close();};
}
