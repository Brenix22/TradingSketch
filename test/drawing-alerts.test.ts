import {test} from 'node:test';
import assert from 'node:assert/strict';
import { AlertStore } from '../src/alert-store.ts';
import {choices,drawingTarget,supportsAlert,type AlertKind} from '../src/drawing-alert.ts';
import {type AlertInput,feedKey} from '../src/alerts.ts';
import type { Drawing } from '../src/model.ts';
import {positionSpec,isPositionKind} from '../src/position.ts';

const instrument='binance:BTCUSDT';
const start=1728000000000;
const zone=[110,100];
function drawing(kind:AlertKind,values:number[]):Drawing {
  return {id:'sample',kind,text:'',anchors:values.map((value,i)=>({value,timestamp:start+i*10000}))};
}
function run(kind:AlertKind,values:number[],condition:AlertInput['condition'],frequency:AlertInput['frequency']='every'){
  const store=new AlertStore(':memory:');
  const target=drawingTarget(drawing(kind,values),isPositionKind(kind)?positionSpec(instrument):undefined);
  const input:AlertInput={instrument,interval:'5m',price:values[0],target,condition,frequency,
    sound:'off',name:'',message:'',desktop:false,volume:0,expires:null};
  store.command({op:'save',input},start);
  const id=[...store.items.keys()][0];
  const rule=()=>store.items.get(id)!;
  const tick=(price:number,i:number)=>store.tick(feedKey(input),{price,time:start+i,sequence:String(i)});
  return {store,tick,rule,id,input,events:()=>store.history().reverse()};
}
test('only supported geometries expose alert actions',()=>{
  assert.equal(supportsAlert('path'),false);
  assert.equal(supportsAlert('note'),false);
  assert.equal(Object.keys(choices('zone')).length,6);
  assert.equal(Object.keys(choices('horizontalRay')).length,5);
  assert.deepEqual(Object.keys(choices('shortPosition')),['position']);
});
for(const [condition,prices,marks] of [
  ['enter',[99,100,103,110,111,109],[100,110]],['exit',[101,104,111,105,98],[110,100]],
  ['inside',[99,105,111],[100]],['outside',[90,105,120],[100,110]],
  ['above',[110,111,104],[110]],['below',[100,99,104],[100]]
] as const)test('reversed rectangle endpoints · '+condition,()=>{
  const {tick,events}=run('zone',zone,condition);
  prices.forEach(tick);
  assert.deepEqual(events().map(e=>e.price),marks);
});
for(const kind of ['shortPosition','longPosition'] as const)for(const close of ['stop','target'] as const){
  test(kind+' only signals entry then '+close,()=>{
    const [entry,stop,target]=kind==='longPosition'?[100,90,120]:[100,110,80];
    const {tick,rule,events}=run(kind,[entry,stop,target,entry],'position','once');
    tick(target,1);tick(target,2);assert.equal(events().length,0);
    tick(entry,3);assert.equal(rule().status,'active');assert.equal(rule().entered,true);
    tick(entry,4);tick(close==='stop'?stop:target,5);tick(entry,6);tick(stop,7);
    assert.deepEqual(events().map(e=>e.price),[entry,close==='stop'?stop:target]);
    assert.match(events()[1].detail!,/Кол-во.*ПР\/УБ/);
    assert.equal(rule().status,'triggered');
  });
}
test('position pause and resume retains entry, new cycle after completion resets it',()=>{
  const {tick,rule,events,id,store}=run('longPosition',[100,90,110,100],'position','once');
  tick(99,1);tick(100,2);store.command({op:'pause',id},start+3);tick(111,4);
  store.command({op:'resume',id},start+5);tick(111,6);assert.equal(events().length,2);
  store.command({op:'resume',id},start+7);assert.equal(rule().entered,undefined);tick(111,8);assert.equal(events().length,2);
});
test('trend line crosses a constant market price as time changes',()=>{
  const {tick,events}=run('trend',[100,110],'down');
  tick(105,0);tick(105,5000);tick(105,9000);
  assert.deepEqual(events().map(e=>e.price),[105]);
});
test('parallel channel follows its slope',()=>{
  const {tick,events}=run('parallelChannel',[100,110,130],'enter');
  tick(115,0);tick(115,5000);
  assert.deepEqual(events().map(e=>e.price),[115]);
});
test('moving an object resets crossing history, deletion pauses and Undo restores',()=>{
  const {store,tick,rule,id,events}=run('horizontalRay',[100],'up');
  tick(98,0);
  const newer=drawing('horizontalRay',[120]);
  store.updateDrawings('binance-spot:BTCUSDT',{upserts:[newer],removals:[]},start+1);
  assert.equal(rule().price,100);
  store.updateDrawings(instrument,{upserts:[newer],removals:[]},start+2);
  tick(121,3);tick(119,4);tick(120,5);
  assert.deepEqual(events().map(e=>e.price),[120]);
  store.updateDrawings(instrument,{upserts:[],removals:['sample']},start+6);
  assert.equal(rule().status,'paused');assert.throws(()=>store.command({op:'resume',id},start+7));
  store.updateDrawings(instrument,{upserts:[newer],removals:[]},start+8);
  assert.equal(rule().status,'active');tick(118,9);tick(121,10);assert.equal(events().length,2);
});
test('bar frequency caps repeated rectangle entries',()=>{
  const {tick,events}=run('zone',zone,'enter','bar');
  [99,101,98,102,97].forEach(tick);tick(101,300001);assert.equal(events().length,2);
});
test('reject mismatched rules and invalid line anchors',()=>{
  assert.throws(()=>run('level',[100],'inside'));
  assert.throws(()=>run('zone',zone,'position','once'));
  assert.throws(()=>run('shortPosition',[100,90,120,100],'position','once'));
  assert.throws(()=>run('trend',[100],'both'));
});

test('restarting a fired alert requires its drawing and uses the updated geometry',()=>{
  const {store,tick,rule,id,events}=run('level',[100],'up','once');
  tick(90,1);tick(101,2);
  store.updateDrawings(instrument,{upserts:[],removals:['sample']},start+3);
  assert.throws(()=>store.command({op:'resume',id},start+4));
  store.updateDrawings(instrument,{upserts:[drawing('level',[120])],removals:[]},start+5);
  assert.equal(rule().status,'triggered');
  store.command({op:'resume',id},start+6);
  tick(90,7);tick(101,8);tick(121,9);
  assert.deepEqual(events().map(e=>e.price),[100,120]);
});
