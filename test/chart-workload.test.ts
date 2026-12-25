import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileStudy} from '../src/study.ts';
import {calculateStructure,mapperOptions} from '../src/structure-mapper.ts';

const bars=Array.from({length:1000},(_,i)=>{
  const close=100+Math.cos(i)*5;
  return {timestamp:i*60000,open:100,high:close+2,low:close-2,close,volume:i};
});

test('empty mapper rows share immutable storage without affecting real pivots',()=>{
  const rows=calculateStructure(bars,5,mapperOptions());
  assert.equal(rows.length,bars.length);
  assert.equal(rows[0],rows[1]);
  assert.ok(Object.isFrozen(rows[0]));
  assert.ok(rows.some(row=>row.points?.length));
});

test('shared study calculations stay local to the current data and settings',()=>{
  const src='indicator("Repeated")\nn=input.int(12)\nplot(ta.ema(close,n))\nplot(ta.ema(close,12))\nplot(ta.ema(high,n))\nplot(ta.atr(12))\nplot(ta.atr(n))';
  const p=compileStudy(src);
  const a=p.calculate(bars).at(-1)!;
  assert.equal(a.v0,a.v1);
  assert.equal(a.v3,a.v4);
  assert.notEqual(a.v0,a.v2);
  const b=p.calculate([...bars.slice(0,-1),{...bars.at(-1)!,close:101}]).at(-1)!;
  assert.notEqual(a.v0,b.v0);
  assert.equal(b.v0,b.v1);
  assert.notEqual(compileStudy(src,{n:5}).calculate(bars).at(-1)!.v0,a.v0);
  assert.deepEqual(p.calculate(bars).at(-1),a);
});
