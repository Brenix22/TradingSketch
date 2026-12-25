import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateAlert, feedKey, reviseAlert, validateAlert, type AlertInput } from '../src/alerts.ts';
import { AlertStore } from '../src/alert-store.ts';
import { parseTrades,tradeFeed } from '../src/alert-feed.ts';
import { shiftBucket, INTERVALS, bucketStart } from '../src/model.ts';

const base:AlertInput={instrument:'binance:BTCUSDT',price:100,name:'Уровень',interval:'5m',condition:'both',frequency:'every',
  desktop:true,sound:'bell',volume:65,message:'тест',expires:null};
const now=Date.UTC(2026,1,2);
const tick=(price:number,i:number)=>({price,time:now+i,sequence:String(i)});
const scenarios:[number[],string[]][]=[
  [[99,101,102,103],['up']],[[99,101,98,102],['up','down','up']],[[102,100,100,99],['down']],
  [[99,100,100,101],['up']],[[100,100,101],[]],[[1000,1,1,1],['down']],[[98,98,99,99],[]],
  [[99,100,99,100],['up','up']],[[101,99,102,100],['down','up','down']]
];
for (const [prices,expected] of scenarios) for (const condition of ['both','up','down'] as const) {
  test('crossing '+condition+' '+prices,()=>{
    const a=reviseAlert({...base,condition},now);
    assert.deepEqual(prices.map((p,i)=>evaluateAlert(a,tick(p,i))?.direction).filter(Boolean),
      expected.filter(dir=>condition==='both'||condition===dir));
  });
}
for (const interval of INTERVALS) for (const frequency of ['bar','close'] as const)
  test('UTC boundary '+interval+' '+frequency,()=>{
    const start=bucketStart(now,interval);
    const a=reviseAlert({...base,interval,frequency},start);
    const result=[99,101,99,101,99].map((price,i)=>evaluateAlert(a,{price,time:shiftBucket(start,interval)+i-3,sequence:String(i)})?.direction);
    assert.deepEqual(result,[undefined,'up',undefined,'up',undefined]);
  });

for (const [key,value] of Object.entries({price:0,volume:101,condition:'any',frequency:'tick',sound:'url',expires:now,interval:'0h',
  name:'a'.repeat(81),message:'b'.repeat(401),instrument:'binance:BTCUSDT:ETHUSDT',desktop:1}))
  test('reject invalid '+key,()=>assert.throws(()=>validateAlert({...base,[key]:value},now)));
for (const price of [NaN,Infinity,-10]) test('reject '+price,()=>assert.throws(()=>validateAlert({...base,price},now)));
for (const [source,raw] of [
  ['binance',{e:'aggTrade',s:'BTCUSDT',T:now,p:'100',a:1}],
  ['binance-spot',{e:'trade',s:'BTCUSDT',T:now,p:'100',t:1}],
  ['okx-spot',{arg:{channel:'trades'},data:[{instId:'BTC-USDT',ts:String(now),px:'100',tradeId:'1'}]}],
  ['bybit-spot',{topic:'publicTrade.BTCUSDT',data:[{s:'BTCUSDT',T:now,p:'100',i:'1'}]}]
] as const) {
  const data=JSON.stringify(raw);
  test(source+' trade',()=>{
    assert.ok(tradeFeed(source,'BTCUSDT').url.startsWith('wss://'));
    assert.deepEqual(parseTrades(source,'BTCUSDT',data,now),[{price:100,time:now,sequence:'1'}]);
  });
  test(source+' wrong symbol',()=>assert.deepEqual(parseTrades(source,'ETHUSDT',data,now),[]));
  test(source+' stale packet',()=>assert.deepEqual(parseTrades(source,'BTCUSDT',data,now+61000),[]));
  test(source+' invalid payload',()=>assert.deepEqual(parseTrades(source,'BTCUSDT','{bad',now),[]));
}
function fixture(input:Partial<AlertInput>={}) {
  const db=new AlertStore(':memory:');
  db.command({op:'save',input:{...base,...input}},now);
  const a=[...db.items.values()][0];
  return {db,id:a.id,send:(price:number,i:number)=>db.tick(feedKey(a),tick(price,i)),get:()=>db.items.get(a.id)!};
}
test('once deactivates and explicit resume arms with fresh baseline',()=>{
  const {db,id,send,get}=fixture({frequency:'once'});
  [99,101,98,102].forEach(send);
  assert.equal(get().status,'triggered');assert.equal(db.history().length,1);
  db.command({op:'resume',id},now+4);
  send(98,5);send(101,6);
  assert.equal(db.history().length,2);
});
test('paused ignores movements',()=>{
  const {db,id,send}=fixture();send(99,1);db.command({op:'pause',id});send(101,2);
  assert.equal(db.history().length,0);
});
test('expired rule cannot resume without extension',()=>{
  const {db,id,send,get}=fixture({expires:now+5});send(99,1);send(101,5);db.expire(now+5);
  assert.equal(get().status,'expired');assert.throws(()=>db.command({op:'resume',id},now+6));assert.equal(db.history().length,0);
});
test('same ticker from a different source ignored',()=>{
  const {db,send}=fixture();send(99,1);db.tick('bybit-spot:BTCUSDT',tick(101,2));assert.equal(db.history().length,0);
});
test('simultaneous triggers, historical event survives removal',()=>{
  const {db,id,send}=fixture();db.command({op:'save',input:base},now);
  send(98,1);send(102,2);db.command({op:'delete',id});assert.equal(db.items.size,1);assert.equal(db.history().length,2);
});
test('same millisecond different events and out of order packets',()=>{
  const {db,send}=fixture();send(99,4);send(102,5);send(98,3);send(102,5);
  db.tick(base.instrument,{...tick(98,5),sequence:'6'});assert.equal(db.history().length,2);
});
test('edit resets side and updates level',()=>{
  const {db,id,send}=fixture();send(90,1);db.command({op:'save',id,input:{...base,price:120}},now+2);
  send(110,3);send(125,4);assert.deepEqual(db.history().map(e=>e.price),[120]);
});
test('last confirmed close seeds first eligible candle',()=>{
  const {db,send}=fixture({frequency:'close'});send(90,-1);send(110,299999);assert.equal(db.history().length,1);
});
test('close-only does not receive live trades',()=>{
  const {db,send}=fixture({frequency:'close'});send(95,1);db.tick(base.instrument,tick(110,2));assert.equal(db.history().length,0);
});
test('bounded event log retains newest 500',()=>{
  const {db,send}=fixture();for(let i=0;i<510;i++) send(i%2?101:99,i);
  assert.equal(db.history().length,500);assert.equal(db.history()[0].time,now+509);
});
test('reject missing custom sound',()=>{
  const {db}=fixture();assert.throws(()=>db.command({op:'save',input:{...base,sound:'custom'}}));
});
test('restart restores rule, settings, log and last fired bar',()=>{
  const root=mkdtempSync(join(tmpdir(),'alert-test-'));
  const path=join(root,'alerts.sqlite');
  let db=new AlertStore(path);
  try {
    db.command({op:'tray',value:true});
    db.command({op:'import',name:'sample.wav',bytes:new Uint8Array([5,6])});
    db.command({op:'save',input:{...base,sound:'custom',frequency:'bar'}},now);
    db.tick(base.instrument,tick(99,1));db.tick(base.instrument,tick(101,2));db.db.close();
    db=new AlertStore(path);
    db.tick(base.instrument,tick(95,3));assert.equal(db.history().length,1);
    assert.equal(db.pref('tray'),'true');assert.equal(db.pref('sound'),'sample.wav');
    assert.deepEqual(db.audio(),new Uint8Array([5,6]));
    assert.equal([...db.items.values()][0].last,now+2);
  } finally {db.db.close();rmSync(root,{recursive:true,force:true});}
});
