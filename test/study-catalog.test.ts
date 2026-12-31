import {test} from 'node:test';
import assert from 'node:assert/strict';
import {builtinStudies} from '../src/builtin-studies.ts';
import {compileStudy} from '../src/study.ts';
import {normalizeIndicators} from '../src/indicators.mts';

const bars=[10,14,20,24].map((close,i)=>({open:close,high:close+2,low:close-2,close,volume:[1,3,0,2][i],timestamp:86340000+i*30000}));
test('portable gallery studies restore, expose inputs and select the correct pane',()=>{
  for(const item of builtinStudies){
    const p=compileStudy(item.source);
    assert.equal(p.overlay,item.id!=='MACD');
    assert.equal(p.plots.length,item.id==='VWAP'?1:3);
    assert.ok(p.params.length);
    const restored=normalizeIndicators([{id:item.id,kind:'CUSTOM',study:{source:item.source}}]);
    assert.equal(restored[0].study!.source,item.source);
    if(item.id==='VWAP')assert.deepEqual(p.calculate(bars).map(r=>r.v0),[10,13,undefined,24]);
    if(item.id==='BB'){
      const {v0,v1,v2}=compileStudy(item.source,{period:2}).calculate(bars)[1];
      assert.deepEqual([v0,v1,v2],[12,16,8]);
    }
    if(item.id==='MACD'){
      const {v0,v1,v2}=p.calculate(bars)[1];
      assert.ok(v1>0&&v2>0&&Math.abs(v0-(v1-v2))<1e-10);
    }
  }
});
test('Pine anchored VWAP, weighted bands, zero volume and Bollinger width',()=>{
  const rows=compileStudy(`indicator("Test")
[v,u,l]=ta.vwap(close, bar_index == 0, 1)
plot(v)
plot(u)
plot(l)
plot(ta.bbw(close,2,2))
plot(ta.vwap)
plot(ta.vwap(close,bar_index == 3))`).calculate(bars);
  assert.equal(rows[1].v0,13);
  assert.equal(rows[1].v1,13+Math.sqrt(3));
  assert.equal(rows[1].v2,13-Math.sqrt(3));
  assert.equal(rows[1].v3,8/12);
  assert.equal(rows[2].v0,13);
  assert.equal(rows[2].v4,undefined);
  assert.equal(rows[2].v5,undefined);
  assert.equal(rows[3].v5,24);
});
