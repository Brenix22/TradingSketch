import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileStudy} from '../src/study.ts';
import {normalizeIndicators,indicatorConfig} from '../src/indicators.mts';
const bars=[1,3,5,3].map((close,i)=>({open:close-1,high:close+2,low:close-2,close,volume:i*20,timestamp:i*60000}));
const example='//@version=6\nindicator("Мой индикатор")\nplot(close)';
const values=(s:string)=>compileStudy('indicator("Test")\nplot('+s+')').calculate(bars).map(r=>r.v0);
test('User study in a new pane recalculates the last candle and appends exactly one point',()=>{
  const p=compileStudy(example);
  assert.equal(p.overlay,false);
  assert.deepEqual(p.calculate(bars).map(r=>r.v0),[1,3,5,3]);
  assert.equal(p.calculate([...bars.slice(0,3),{...bars[3],close:7}])[3].v0,7);
  assert.equal(p.calculate([...bars,bars[3]]).length,5);
});
test('EMA, SMA, RSI, min/max and deviation against hand-computed series',()=>{
  assert.deepEqual(values('ta.sma(close, 2)'),[undefined,2,4,4]);
  assert.deepEqual(values('ta.ema(close, 3)'),[1,2,3.5,3.25]);
  assert.deepEqual(values('ta.rsi(close, 2)'),[undefined,undefined,100,50]);
  assert.deepEqual(values('ta.lowest(close,2)'),[undefined,1,3,3]);
  assert.deepEqual(values('ta.highest(close,2)'),[undefined,3,5,5]);
  assert.deepEqual(values('ta.stdev(close,2)'),[undefined,1,1,1]);
});
test('History, conditionals, warm-up, crossover and gaps',()=>{
  assert.deepEqual(values('nz(close[1])'),[0,1,3,5]);
  assert.deepEqual(values('ta.crossover(close,3) ? high : na'),[undefined,undefined,7,undefined]);
  assert.deepEqual(values('close / volume'),[undefined,0.15,0.125,0.05]);
  assert.deepEqual(values('2 + 3 * close'),[5,11,17,11]);
});
test('Per-instance parameters and styles are independent',()=>{
  const source='indicator("Канал",overlay=true)\na=input.int(2,"Длина",minval=1)\ns=input.source(close)\nplot(ta.sma(s,a),color=color.red)\nhline(3)';
  const p=compileStudy(source,{a:3,s:'high'},['#abcdef']);
  assert.equal(p.calculate(bars)[2].v0,5);
  assert.equal(p.plots[0].color,'#abcdef');
  assert.equal(compileStudy(source).calculate(bars)[2].v0,4);
  assert.throws(()=>compileStudy(source,{a:0}),/Строка 2/);
});
test('Unsupported statements and invalid expressions are rejected before chart mutation',()=>{
  for(const s of ['alert("bad")','plot(unknown)','plot(ta.sma(close,0))','plot(close','plot(close,color=color.no)','plot('+ '('.repeat(80)+'close'+')'.repeat(80)+')']){
    assert.throws(()=>compileStudy(example+'\n'+s),/Строка 4/);
  }
});
test('30 independent instances survive JSON restore alongside malformed data',()=>{
  const items=Array.from({length:30},(_,i)=>({id:'i'+i,kind:'CUSTOM',study:{source:example}}));
  const result=normalizeIndicators([...JSON.parse(JSON.stringify(items)),{id:'bad',kind:'CUSTOM',study:{source:'?'}}]);
  assert.equal(new Set(result.map(item=>indicatorConfig(item).paneId)).size,30);
  assert.deepEqual(normalizeIndicators(JSON.parse(JSON.stringify(result))),result);
});
