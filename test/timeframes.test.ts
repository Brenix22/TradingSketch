import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketStart, shiftBucket, sourceInterval, isInterval, INTERVALS, SUPPORTED_INTERVALS, MINUTE } from '../src/model.ts';
import { visibleOnInterval } from '../src/drawing-settings.ts';
import { binanceBars } from '../src/binance.ts';
import { spotBars } from '../src/spot-markets.ts';
import { findIntervals, savedIntervals, intervalTitle } from '../src/timeframes.ts';

test('timeframe shortcuts distinguish minutes from months and preserve old aliases',()=>{
  for (const [q,k] of Object.entries({'30':'30m','10mi':'10m','2ч':'2h','2 hours':'2h','60':'1h','240':'4h','1м':'1m','1М':'1M','3M':'3M','1Н':'1w','Д':'1d'}))
    assert.equal(findIntervals(q)[0],k,q);
  for(const q of ['','0','0m','-10','10x','99z']) assert.deepEqual(findIntervals(q),[]);
  assert.equal(intervalTitle('2h','ru'),'2 часа');
  assert.equal(intervalTitle('2h'),'2 hours');
  assert.deepEqual(findIntervals('10'),['10m','10h','10d','10w','10M']);
  assert.deepEqual(findIntervals('10m'),['10m','10M']);
  assert.deepEqual(findIntervals('10mi'),['10m']);
  assert.equal(intervalTitle('1M','ru'),'1 месяц');
  assert.equal(intervalTitle('1M'),'1 month');
  assert.deepEqual(savedIntervals('["1h","1h","n/a","1m"]',[]),['1m','1h']);
  assert.deepEqual(savedIntervals('broken',['15m']),['15m']);
  assert.deepEqual(savedIntervals('[]',['15m']),[]);
});
test('calendar periods use month starts and leap years',()=>{
  const jan=Date.UTC(2024,0,1);
  assert.equal(shiftBucket(jan,'1M',2),Date.UTC(2024,2,1));
  assert.equal(bucketStart(Date.UTC(2024,2,31),'3M'),jan);
  assert.equal(shiftBucket(jan,'12M'),Date.UTC(2025,0,1));
  assert.equal(shiftBucket(jan,'6M',-1),Date.UTC(2023,6,1));
});
const start=Date.UTC(2025,0,1);
test('custom intervals have canonical keys across Russian, Latin, duration and clock input',()=>{
  for (const [q,k] of Object.entries({'90':'90m','1ч 30м':'90m','1:30':'90m','2h15m':'135m','125 мин':'125m',
    '120м':'2h','24ч':'1d','1440':'1d','52н':'52w','365д':'365d','12М':'12M'}))
    assert.equal(findIntervals(q)[0],k,q);
  for (const q of ['1:60','1.5h','25ч','1441','0д','366д','53н','13М','1h75m','-2']) assert.deepEqual(findIntervals(q),[],q);
  assert.deepEqual(savedIntervals('["90m","1h","90m","2h","60m","bad","2d"]',[]),['1h','90m','2h','2d']);
  assert.equal(isInterval('90m'),true);
  for(const k of ['0m','90M','1441m','60m',null,{},'constructor']) assert.equal(isInterval(k),false);
});
test('every custom period has reversible boundaries and a native divisor',()=>{
  for (const k of SUPPORTED_INTERVALS) {
    const time=start+86400000-1;
    const open=bucketStart(time,k);
    const next=shiftBucket(open,k);
    assert.ok(open<=time && time<next,k);
    assert.equal(shiftBucket(next,k,-1),open,k);
    assert.equal(bucketStart(next,k),next,k);
    assert.equal(bucketStart(open,sourceInterval(k)),open,k);
  }
});
test('legacy all-period drawings carry over while explicit filters remain local',()=>{
  assert.ok(visibleOnInterval([...INTERVALS],'90m'));
  assert.ok(visibleOnInterval(['90m'],'90m'));
  assert.ok(!visibleOnInterval(['1h','2h'],'90m'));
});
test('90m uses three 30m bars with correct OHLCV on every market',async()=>{
  for (const source of ['binance','binance-spot','bybit-spot','okx-spot'] as const) {
    const api:typeof fetch=async url=>{
      const params=new URL(String(url)).searchParams;
      assert.equal(params.get('interval')??params.get('bar'),source==='bybit-spot'?'30':'30m');
      const list=[[start,10,15,8,11,1],[start+30*MINUTE,11,16,6,9,2],[start+60*MINUTE,9,13,7,12,4]];
      return Response.json(source==='bybit-spot'?{retCode:0,result:{category:'spot',symbol:'BTCUSDT',list}}:source==='okx-spot'?{code:'0',data:list}:list);
    };
    const bars=source==='binance'?await binanceBars('BTCUSDT','90m',{limit:1},api):await spotBars(source,'BTCUSDT','90m',{limit:1},api);
    assert.deepEqual(bars,[{timestamp:start,open:10,high:16,low:6,close:12,volume:7}]);
  }
});
test('a 127m OKX bucket spans pages; missing interior minutes suppress it',async()=>{
  const before=start+127*MINUTE;
  for (const gap of [false,true]) {
    let pages=0;
    const api:typeof fetch=async url=>{
      pages++;
      const params=new URL(String(url)).searchParams;
      const from=Number(params.get('before'))+1, end=Number(params.get('after'));
      assert.ok(end-from<=100*MINUTE);
      const data=[];
      for(let t=from;t<end;t+=MINUTE) if (!gap || t!==start+4*MINUTE) data.push([t,10,11,8,9,1]);
      return Response.json({code:'0',data});
    };
    const bars=await spotBars('okx-spot','BTCUSDT','127m',{limit:1,before},api);
    assert.equal(pages,2);
    assert.deepEqual(bars,gap?[]:[{timestamp:start,open:10,high:11,low:8,close:9,volume:127}]);
  }
});
test('a short last 10-hour candle stops at UTC midnight in both directions',()=>{
  assert.equal(shiftBucket(start,'10h',3),start+86400000);
  assert.equal(bucketStart(start+86399999,'10h'),start+20*3600000);
  assert.equal(shiftBucket(start+86400000,'10h',-1),start+20*3600000);
});
const rows=[0,1,2,3].map(i=>[start+300000*i,10+i,20+i,8-i,12+i,10+i]);
test('10m futures and spot bars have the same OHLCV and omit partial page edges',async()=>{
  const api:typeof fetch=async url=>{
    assert.equal(new URL(String(url)).searchParams.get('interval'),'5m');
    return Response.json(rows.slice(1));
  };
  const expected=[{timestamp:start+600000,open:12,high:23,low:5,close:15,volume:25}];
  assert.deepEqual(await binanceBars('BTCUSDT','10m',{limit:3},api),expected);
  assert.deepEqual(await spotBars('binance-spot','BTCUSDT','10m',{limit:3},api),expected);
  assert.deepEqual(await binanceBars('BTCUSDT','10m',{limit:3},async()=>Response.json(rows.slice(0,3))),[
    {timestamp:start,open:10,high:21,low:7,close:13,volume:21}
  ]);
});
test('30m uses the direct native feed for every supported exchange',async()=>{
  for (const source of ['binance','binance-spot','bybit-spot','okx-spot'] as const) {
    const api:typeof fetch=async url=>{
      const params=new URL(String(url)).searchParams;
      assert.equal(params.get('interval')??params.get('bar'),source==='bybit-spot'?'30':'30m');
      const list=[rows[0]];
      return Response.json(source==='bybit-spot'?{retCode:0,result:{category:'spot',symbol:'BTCUSDT',list}}:source==='okx-spot'?{code:'0',data:list}:list);
    };
    const bars=source==='binance'?await binanceBars('BTCUSDT','30m',{limit:1},api):await spotBars(source,'BTCUSDT','30m',{limit:1},api);
    assert.equal(bars[0].timestamp,start);
  }
});
