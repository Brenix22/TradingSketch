import test from 'node:test';
import assert from 'node:assert/strict';
import { candleStream } from '../src/binance-live.ts';
import { marketResponse } from '../scripts/market-proxy.mjs';

const start=Date.UTC(2026,1,1);
test('Bybit spot matches the selected pair, interval and candle bounds',()=>{
  const s=candleStream('BTCUSDT','5m','bybit-spot');
  const topic='kline.5.BTCUSDT';
  assert.deepEqual(JSON.parse(s.subscribe!).args,[topic]);
  const data=[{start,end:start+299999,interval:'5',open:'10',high:'12',low:'8',close:'11',volume:'3',confirm:false}];
  const parse=(name:string)=>s.parse(JSON.stringify({topic:name,ts:start+1000,data}));
  assert.equal(parse(topic)?.bar.close,11);
  assert.equal(parse('kline.5.ETHUSDT'),undefined);
  data[0].end++;
  assert.equal(parse(topic),undefined);
});
test('OKX uses UTC day boundaries and reads base volume and finality',()=>{
  const s=candleStream('BTCUSDT','1d','okx-spot');
  const arg={channel:'candle1Dutc',instId:'BTC-USDT'};
  assert.deepEqual(JSON.parse(s.subscribe!).args,[arg]);
  const data=[[String(start),'10','12','8','11','3','33','33','1']];
  const parsed=s.parse(JSON.stringify({arg,data}));
  assert.equal(parsed?.closed,true);
  assert.equal(parsed?.bar.volume,3);
  assert.equal(s.parse('pong'),undefined);
  assert.equal(s.parse(JSON.stringify({arg:{...arg,channel:'candle1D'},data})),undefined);
});
test('Binance spot and futures use separate stream hosts',()=>{
  assert.equal(candleStream('ETHUSDT','1h','binance-spot').url,'wss://data-stream.binance.vision/ws/ethusdt@kline_1h');
  assert.match(candleStream('ETHUSDT','1h').url,/fstream\.binance\.com/);
});
test('market fallback restricts destination and preserves rate limits',async()=>{
  const path='/api/market/fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT';
  let calls=0;
  const request=async(url:string)=>{
    calls++;
    assert.equal(url,'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT');
    return new Response('{}',{status:429,headers:{'retry-after':'30'}});
  };
  for(const [route,method,site] of [[path,'POST','same-origin'],[path,'GET','cross-site'],['/api/market/example.org','GET','same-origin']])
    assert.equal((await marketResponse(route,method,site,request)).status,403);
  const r=await marketResponse(path,'GET','same-origin',request);
  assert.equal(r.status,429);
  assert.equal(r.headers.get('retry-after'),'30');
  assert.equal(calls,1);
});
