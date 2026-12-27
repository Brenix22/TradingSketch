import {test} from 'node:test';
import assert from 'node:assert/strict';
import {trimSnapshots} from '../src/stream-cache.ts';

test('switching many markets keeps active and recovering snapshots and evicts old unused entries',()=>{
  const cache=new Map(Array.from({length:100},(_,i)=>[String(i),i]));
  trimSnapshots(cache,new Set(['0']),new Set(['1']));
  assert.equal(cache.size,32);
  assert.ok(cache.has('0') && cache.has('1') && cache.has('99'));
  assert.ok(!cache.has('2'));
});
