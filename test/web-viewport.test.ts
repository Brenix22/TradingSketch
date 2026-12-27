import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeViews, encodeViews } from '../src/web-viewport.ts';

const view={zoom:6,anchor:1735689600000,rightInset:12,following:false};
test('browser reopens independent primary and split chart viewports',()=>{
  const views=new Map([['tab',new Map([['demo:BTCUSDT:5m',view]])],['tab:1',new Map([['demo:BTCUSDT:5m',{...view,following:true}]])]]);
  assert.deepEqual(decodeViews(encodeViews(views)),views);
});
test('invalid saved ranges and broken browser data do not prevent loading a valid panel',()=>{
  assert.equal(decodeViews('{').size,0);
  const data=JSON.stringify([['tab',[['bad',{...view,priceRange:{from:'abc'}}],['ok',view]]]]);
  assert.deepEqual([...decodeViews(data).get('tab')!.keys()],['ok']);
});
