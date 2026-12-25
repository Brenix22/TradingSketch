import test from 'node:test';
import assert from 'node:assert/strict';
import {marketNetwork} from '../src/market-network.ts';
import {chartRequests,retryDelay,spotPolling} from '../src/chart-requests.ts';
import {watchPrices,priceSocket} from '../src/watch-prices.ts';
import {dailySessionStart} from '../src/model.ts';

const url='https://exchange.invalid/history';
test('outage holds background bursts without blocking the next active chart request',async()=>{
  let count=0;
  const pool=marketNetwork(async()=>{
    if (++count<=2) throw Error('offline');
    return Response.json(1);
  });
  const background=Array.from({length:50},(_,i)=>pool.withClient({priority:2},()=>pool.get(url+i)));
  const results=await Promise.allSettled(background);
  assert.equal(results.filter(r=>r.status==='rejected').length,50);
  assert.equal(count,2);
  assert.equal((await pool.get(url)).status,200);
});
test('spot retry after failed history uses one second, then three, then normal polling',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let count=0;
  const loop=spotPolling(async()=>{if(++count===1) throw Error('offline');},()=>{},true);
  for(const [ms,expected] of [[999,0],[1,1],[2999,1],[1,2],[9999,2],[1,3]]){
    t.mock.timers.tick(ms);
    await Promise.resolve();
    assert.equal(count,expected);
  }
  loop.stop();
});
const request={instrument:'binance:BTCUSDT',interval:'5m'} as const;
test('simultaneous panes share just one response, with independent body reads and no preload',async()=>{
  let count=0;
  const pool=marketNetwork(async()=>Response.json(++count));
  const reads=await Promise.all(Array.from({length:16},async()=> (await pool.get(url)).json()));
  assert.deepEqual(reads,Array(16).fill(1));
  assert.equal(await (await pool.get(url)).json(),2);
});
test('switching a pane only cancels its own subscription',async()=>{
  let aborted=0;
  const pool=marketNetwork(async(_,init)=>{
    init!.signal!.addEventListener('abort',()=>aborted++);
    return Response.json(1);
  });
  const a=new AbortController(),b=new AbortController();
  const first=pool.withClient({priority:0,signal:a.signal},()=>pool.get(url));
  const second=pool.withClient({priority:1,signal:b.signal},()=>pool.get(url));
  a.abort();
  await assert.rejects(first);
  assert.equal(await (await second).json(),1);
  assert.equal(aborted,0);
  const last=pool.withClient({priority:1,signal:b.signal},()=>pool.get(url));
  b.abort();
  await assert.rejects(last);
  assert.equal(aborted,1);
});
test('two background slots leave capacity for chart and another host, queued chart overtakes background',async()=>{
  const calls:string[]=[];
  const release:Array<()=>void>=[];
  const pool=marketNetwork(async input=>{
    calls.push(String(input));
    await new Promise<void>(r=>release.push(r));
    return Response.json(1);
  });
  const jobs=[2,2,2,1,1,1,0].map((priority,i)=>pool.withClient({priority},()=>pool.get(url+i)));
  jobs.push(pool.get('https://second.invalid/'));
  assert.deepEqual(calls,[url+0,url+1,url+3,url+4,'https://second.invalid/']);
  release[0]();
  await new Promise(r=>setImmediate(r));
  assert.equal(calls[5],url+6);
  for(let i=1;i<jobs.length;i++){release[i]();await new Promise(r=>setImmediate(r));}
  await Promise.all(jobs);
});
test('Retry-After blocks only the affected exchange',async()=>{
  let count=0;
  const pool=marketNetwork(async()=>++count===1?new Response(null,{status:429,headers:{'Retry-After':'60'}}):Response.json(2));
  assert.equal((await pool.get(url)).status,429);
  await assert.rejects(pool.get(url+'/new'),/Rate limited/);
  assert.equal((await pool.get('https://other.invalid')).status,200);
  assert.equal(count,2);
});
test('empty chart retries and delivers only the successful load',async()=>{
  assert.deepEqual([0,1,2,3,4,5,9].map(retryDelay),[1000,3000,5000,10000,20000,30000,30000]);
  let n=0;
  const loads=chartRequests({cancelLoads:async()=>{},bars:async()=>({bars:[],more:false,error:++n===1?'HTTP 503':undefined})},1);
  assert.equal((await loads.load(request)).error,undefined);
  assert.equal(n,2);
});
test('switch during retry suppresses stale result and further calls',async()=>{
  let n=0;
  const loads=chartRequests({cancelLoads:async()=>{},bars:async()=>{n++;return {bars:[],more:false,error:'unreachable'};}},0);
  const pending=loads.load(request);
  await new Promise(r=>setImmediate(r));
  loads.cancel();
  await assert.rejects(pending);
  assert.equal(n,1);
});
test('no retry on invalid symbols or replacement of populated history',async()=>{
  for(const page of [{bars:[],more:false,error:'Unknown instrument.'},{bars:[{open:1,high:1,low:1,close:1,timestamp:1,volume:0}],more:true,error:'unreachable'}]){
    const loader=chartRequests({bars:async()=>page,cancelLoads:async()=>{}},0);
    assert.equal(await loader.load(request),page);
  }
});
test('spot tick cannot overlap manual recovery',async()=>{
  let count=0;
  const loop=spotPolling(async()=>{count++;},assert.fail);
  await Promise.all([loop.poll(),loop.poll()]);
  loop.stop();
  assert.equal(count,1);
});
test('daily open stays market-specific, chart prices supersede ticker snapshots',async()=>{
  let calls=0;
  const prices=watchPrices(async()=>94,async()=>120);
  const daily=async()=>{calls++;return {timestamp:dailySessionStart(),open:100,close:95};};
  const get=async (feed:'binance'|'binance-spot')=>(await prices.quotes(feed,['BTCUSDT','BTCUSDT'],daily))[0].percent;
  assert.equal(await get('binance'),-5);
  assert.equal(await get('binance'),-6);
  assert.equal(await get('binance-spot'),-5);
  assert.equal(await get('binance-spot'),20);
  prices.observe('binance','BTCUSDT',101);
  assert.equal(await get('binance'),1);
  assert.equal(calls,2);
});
test('watchlist falls back when socket is down and resets daily open at UTC midnight',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,1,2)});
  const prices=watchPrices(async()=>undefined);
  let open=100;
  const read=async()=>prices.quotes('binance',['SOLUSDT'],async()=>({timestamp:dailySessionStart(),open,close:90}));
  assert.equal((await read())[0].change,-10);
  assert.equal((await read())[0].price,90);
  prices.observe('binance','SOLUSDT',105);
  open=80;
  t.mock.timers.tick(86400000);
  assert.equal((await read())[0].change,10);
});
test('one quote socket multiplexes two symbols and correlates out-of-order replies',async()=>{
  const sent:any[]=[];
  const ws:any={readyState:0,send:(m:string)=>sent.push(JSON.parse(m)),close(){}};
  let connections=0;
  const read=priceSocket('wss://test.invalid',()=>{connections++;return ws;});
  const result=Promise.all([read('BTCUSDT'),read('ETHUSDT')]);
  ws.readyState=1;ws.onopen();
  for(const {id,params} of sent.reverse()) ws.onmessage({data:JSON.stringify({id,status:200,result:{symbol:params.symbol,price:String(10*id)}})});
  assert.deepEqual(await result,[10,20]);
  assert.equal(connections,1);
  ws.onclose();
  assert.equal(await read('BTCUSDT'),undefined);
});
