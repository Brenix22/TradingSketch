import {evaluateAlert,validateAlert} from '../../src/alerts.ts';
import {bucketStart} from '../../src/model.ts';

const feeds={
  binance:s=>'https://fapi.binance.com/fapi/v1/klines?interval=1m&limit=6&symbol='+s,
  'binance-spot':s=>'https://data-api.binance.vision/api/v3/klines?interval=1m&limit=6&symbol='+s,
  'bybit-spot':s=>'https://api.bybit.com/v5/market/kline?category=spot&interval=1&limit=6&symbol='+s,
  'okx-spot':s=>'https://www.okx.com/api/v5/market/history-candles?bar=1m&limit=6&instId='+s.slice(0,-4)+'-USDT'
};
export function prepare(input,previous,now){
  if(!Array.isArray(input))throw Error();
  const ids=new Set();
  const prior=new Map(previous.map(a=>[a.id,a]));
  return input.map(r=>{
    if(!/^[a-z0-9-]{1,64}$/i.test(r.id)||ids.has(r.id)||!Number.isSafeInteger(r.armed)||r.armed>now+60000)throw Error();
    ids.add(r.id);
    const [feed,symbol]=r.instrument.split(':');
    if(!Object.hasOwn(feeds,feed)||!/^[A-Z0-9]+USDT$/.test(symbol))throw Error();
    const target=r.target?{id:r.id,kind:r.target.kind,anchors:r.target.anchors.map(({value,timestamp})=>({value,timestamp}))}:undefined;
    const clean=validateAlert({...r,target,name:'',message:'',desktop:true,sound:'off',volume:0},now);
    const candidate=prior.get(r.id),old=candidate?.armed===r.armed?candidate:undefined;
    if(old&&old.condition===clean.condition&&old.instrument===clean.instrument&&old.price===clean.price&&
       old.frequency===clean.frequency&&old.interval===clean.interval&&JSON.stringify(old.target)===JSON.stringify(target))
      return {...old,expires:clean.expires,localFire:Math.max(old.localFire??0,Number.isSafeInteger(r.last)&&r.last<=now?r.last:0)};
    const baseline=Number.isFinite(r.previous)&&r.previous>0?r.previous:undefined;
    return {...clean,id:r.id,armed:r.armed,created:now,status:'active',seen:now-1,previous:baseline};
  });
}
function parse(list,now){
  const rows=list.map(r=>({start:+r[0],open:+r[1],high:+r[2],low:+r[3],close:+r[4]}))
    .filter(r=>r.start+60000<=now&&r.start>now-480000&&Object.values(r).every(v=>Number.isFinite(v)&&v>0))
    .sort((a,b)=>a.start-b.start);
  if(!rows.length||rows.at(-1).start<now-150000)throw Error();
  return rows;
}
async function socketQuote(feed,symbol,now){
  const spot=feed==='binance-spot',bybit=feed==='bybit-spot',okx=feed==='okx-spot';
  const url=spot?'https://ws-api.binance.com/ws-api/v3':bybit?'https://stream.bybit.com/v5/public/spot':
    okx?'https://ws.okx.com/ws/v5/public':'https://ws-fapi.binance.com/ws-fapi/v1';
  const response=await fetch(url,{headers:{Upgrade:'websocket'},redirect:'manual',signal:AbortSignal.timeout(4000)});
  const ws=response.webSocket;
  if(!ws)throw Error('ws '+response.status);
  ws.accept();
  try{
    const value=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('timeout')),4500);
      function stop(){clearTimeout(timer);reject(Error('socket'));}
      ws.addEventListener('error',stop);
      ws.addEventListener('close',stop);
      ws.addEventListener('message',e=>{
        try{
          const m=JSON.parse(e.data);
          if((bybit||okx)&&!m.data)return;
          clearTimeout(timer);
          resolve(okx?m.data?.[0]?.last:bybit?m.data?.lastPrice:m.result);
        }catch{stop();}
      });
      ws.send(JSON.stringify(okx?{op:'subscribe',args:[{channel:'tickers',instId:symbol.slice(0,-4)+'-USDT'}]}:
        bybit?{op:'subscribe',args:['tickers.'+symbol]}:
        {id:1,method:spot?'klines':'ticker.price',params:spot?{symbol,interval:'1m',limit:6}:{symbol}}));
    });
    if(spot)return parse(value,now);
    const close=Number(bybit||okx?value:value?.price);
    if(!Number.isFinite(close)||close<=0)throw Error();
    return [{sample:true,start:now,open:close,high:close,low:close,close}];
  }finally{ws.close(1000);}
}
export async function candles(instrument,now){
  const [feed,symbol]=instrument.split(':');
  try{
    const response=await fetch(feeds[feed](symbol),{redirect:'manual',signal:AbortSignal.timeout(4000)});
    if(!response.ok)throw Error(String(response.status));
    const json=await response.json();
    return parse(json.result?.list??json.data??json,now);
  }catch(e){
    return socketQuote(feed,symbol,now);
  }
}
export function evaluateMinutes(rule,rows){
  const events=[];
  for(const row of rows){
    if(row.sample&&rule.frequency==='close')continue;
    const time=row.sample?row.start:row.start+59999;
    if(rule.status!=='active'||time<=rule.seen)continue;
    if(rule.expires!==null&&time>=rule.expires){rule.status='expired';break;}
    if(rule.frequency==='close'&&bucketStart(time,rule.interval)===bucketStart(time+1,rule.interval))continue;
    const full=row.start>=rule.created;
    if(rule.previous===undefined&&!full)rule.previous=row.close;
    // Extremes prove a touch, but not the order of intrabar trades.
    // Avoid guessing the path for positions, channels and sloping lines.
    const flat=!rule.target||['level','horizontalRay'].includes(rule.target.kind);
    const values=[row.close];
    if(rule.frequency!=='close'&&flat&&full){
      const start=rule.previous??row.open;
      if(rule.previous===undefined)rule.previous=start;
      if(rule.condition==='above'||(start<rule.price&&['both','up'].includes(rule.condition)))values.unshift(row.high);
      if(rule.condition==='below'||(start>rule.price&&['both','down'].includes(rule.condition)))values.unshift(row.low);
    }
    for(const [index,price] of values.entries()){
      const event=evaluateAlert(rule,{price,time,sequence:time+'-'+index});
      if(event){
        if(!rule.localFire||time-rule.localFire>=60000)events.push({...event,armed:rule.armed,completed:rule.status==='triggered'});
        break;
      }
    }
    rule.previous=row.close;
  }
  return events;
}
