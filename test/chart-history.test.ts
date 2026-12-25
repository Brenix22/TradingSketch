import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createNavigationHistory, preferNavigation, nextHistoryOrder} from '../src/chart-history.mts';

const btc = {instrument:'binance:BTCUSDT', interval:'5m'} as const;
const thirty = {...btc, interval:'30m'} as const;
const spot = {...thirty, instrument:'binance-spot:BTCUSDT'} as const;

test('undo/redo restores timeframe and listing without mixing tabs',()=>{
  const h=createNavigationHistory();
  h.record('first',btc,thirty);
  h.record('first',thirty,spot);
  assert.equal(h.replay('second','undo',spot),undefined);
  assert.equal(h.replay('first','undo',btc),undefined);
  assert.deepEqual(h.replay('first','undo',{...spot}),thirty);
  assert.deepEqual(h.replay('first','undo',thirty),btc);
  assert.deepEqual(h.replay('first','redo',btc),thirty);
  assert.deepEqual(h.replay('first','redo',thirty),spot);
  h.forget('first');
  assert.equal(h.order('first','undo',spot),undefined);
});

test('same interval keeps redo, new interval replaces the branch',()=>{
  const h=createNavigationHistory();
  h.record('tab',btc,thirty);
  h.replay('tab','undo',thirty);
  h.record('tab',btc,{...btc});
  assert.ok(h.order('tab','redo',btc));
  h.record('tab',btc,{...btc,interval:'1h'});
  assert.equal(h.order('tab','redo',btc),undefined);
  assert.deepEqual(h.replay('tab','undo',{...btc,interval:'1h'}),btc);
});

test('one wheel gesture records its first and last views and drops a round trip',()=>{
  const history=createNavigationHistory<typeof btc & {zoom:number}>((a,b)=>a.zoom===b.zoom);
  const view=(zoom:number)=>({...btc,zoom});
  const wheel={};
  history.record('t',view(8),view(10),wheel);
  history.record('t',view(10),view(12),wheel);
  assert.equal(history.replay('t','undo',btc)?.zoom,8);
  assert.equal(history.order('t','undo',btc),undefined);
  assert.equal(history.replay('t','redo',btc)?.zoom,12);
  const next={};
  history.record('t',view(12),view(11),next);
  history.record('t',view(11),view(12),next);
  assert.equal(history.replay('t','undo',btc)?.zoom,8);
});

test('interleaved drawing and timeframe actions replay in chronological order',()=>{
  const h=createNavigationHistory();
  const first=nextHistoryOrder();
  h.record('tab',btc,thirty);
  const last=nextHistoryOrder();
  const order=h.order('tab','undo',thirty);
  assert.equal(preferNavigation('undo',order,last),false);
  assert.equal(preferNavigation('undo',order,first),true);
  h.replay('tab','undo',thirty);
  const redo=h.order('tab','redo',btc);
  assert.equal(preferNavigation('redo',redo,first),false);
  assert.equal(preferNavigation('redo',redo,last),true);
  h.clearRedo('tab');
  assert.equal(h.order('tab','redo',btc),undefined);
});
