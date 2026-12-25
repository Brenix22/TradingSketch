import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileStudy} from '../src/study.ts';
import {normalizeIndicators,indicatorConfig} from '../src/indicators.mts';

const bars=[10,12,16,14,9].map((close,i)=>({open:close,high:close+1,low:close-1,close,volume:i+1,timestamp:i*60000}));
const program=(s:string)=>compileStudy('indicator("Test")\n'+s);
const values=(s:string)=>program('plot('+s+')').calculate(bars).map(r=>r.v0);
const check=(actual:number,expected:number)=>assert.ok(Math.abs(actual-expected)<1e-8,actual+' != '+expected);

test('true range includes gaps, ATR seeds with SMA and smooths using Wilder',()=>{
  assert.deepEqual(values('ta.tr'),[undefined,3,5,3,6]);
  assert.deepEqual(values('ta.tr(true)'),[2,3,5,3,6]);
  assert.deepEqual(values('ta.atr(2)'),[undefined,2.5,3.75,3.375,4.6875]);
});
test('volume, weighted windows, missing observations and zero denominators',()=>{
  check(values('ta.wma(close,3)')[2]!,82/6);
  check(values('ta.vwma(close,3)')[3]!,128/9);
  assert.deepEqual(values('math.sum(volume,2)'),[undefined,3,5,7,9]);
  assert.deepEqual(values('ta.cum(volume)'),[1,3,6,10,15]);
  assert.deepEqual(values('ta.vwma(close,2)'),[undefined,34/3,72/5,104/7,101/9]);
  assert.deepEqual(program('plot(ta.vwma(close,2))').calculate(bars.map(b=>({...b,volume:0}))),bars.map(()=>({})));
  assert.deepEqual(values('ta.wma(close[1],2)'),[undefined,undefined,34/3,44/3,44/3]);
});
test('momentum, stochastic, math and implicit high/low sources',()=>{
  assert.deepEqual(values('ta.change(close,2)'),[undefined,undefined,6,2,-7]);
  assert.deepEqual(values('ta.mom(close,2)'),values('ta.change(close,2)'));
  check(values('ta.roc(close,1)')[1]!,20);
  assert.deepEqual(values('ta.highest(2)'),[undefined,13,17,17,15]);
  assert.deepEqual(values('ta.lowest(2)'),[undefined,9,11,13,8]);
  check(values('ta.stoch(close, high, low, 3)')[2]!,87.5);
  assert.deepEqual(values('math.max(math.pow(2,3),math.round(close/2),math.floor(3.9))'),[8,8,8,8,8]);
});
test('event history has no lookahead and is recomputed on a live update',()=>{
  assert.deepEqual(values('ta.barssince(close>13)'),[undefined,undefined,0,0,1]);
  assert.deepEqual(values('ta.valuewhen(close>13,high,1)'),[undefined,undefined,undefined,17,17]);
  const p=program('plot(ta.valuewhen(close<10,low,0))');
  assert.equal(p.calculate(bars)[4].v0,8);
  assert.deepEqual(p.calculate([...bars.slice(0,4),bars[0]])[4],{});
});
const macd=`//@version=6
indicator("MACD", shorttitle="MACD", timeframe="", timeframe_gaps=true)
src = input(close, "Источник")
fast = input.int(2, title="Быстрая", minval=1, tooltip="Период", inline="A")
[m,s,h] = ta.macd(source=src, fastlen=fast, slowlen=3, siglen=2)
plot(m)
plot(s)
plot(h, style=plot.style_histogram, color=color.new(color.red, 20))`;
test('MACD tuple, named arguments, input overrides and restored settings',()=>{
  const p=compileStudy(macd);
  const row=p.calculate(bars)[1];
  check(row.v0,1/3);check(row.v1,2/9);check(row.v2,1/9);
  assert.equal(p.plots[2].color,'#f23645cc');
  const [item]=normalizeIndicators([{kind:'CUSTOM',id:'a',study:{source:macd,settings:{fast:3}}}]);
  assert.ok(item);assert.equal(indicatorConfig(item).paneId,'pane-a');
  assert.equal((indicatorConfig(item) as any).figures[2].baseValue,0);
  assert.equal(compileStudy(macd,item.study!.settings).calculate(bars)[1].v0,0);
});
test('bands support discarded values, multi-line call and input multipliers',()=>{
  const p=program('n=input(2)\nk=input.float(2.0)\n[_,u,l]=ta.bb(\n close,n,k)\n[_,_,z]=ta.bb(close,n,1)\nplot(u)\nplot(l)\nplot(z)');
  assert.deepEqual(p.calculate(bars)[1],{v0:13,v1:9,v2:10});
  assert.deepEqual(values('ta.sma(length=2,source=close)'),[undefined,11,14,15,11.5]);
});

test('narrow bands retain price differences at high nominal prices',()=>{
  const [a,b]=bars;
  const result=program('[_,u,l]=ta.bb(close,2,2)\nplot(u-l)').calculate([{...a,close:100000},{...b,close:100000.00001}]);
  check(result[1].v0,0.00002);
});
test('Supertrend changes direction only when closing across the trailing band',()=>{
  const p=program('[st,d]=ta.supertrend(1,2)\nplot(st)\nplot(d)');
  assert.deepEqual(p.calculate(bars).slice(1),[{v0:14.5,v1:1},{v0:12.25,v1:-1},{v0:12.25,v1:-1},{v0:13.6875,v1:1}]);
});
test('conditional colors render by bar and follow a last-bar correction',()=>{
  const source=`indicator("Momentum")
up=input.color(color.rgb(10,20,30), "Рост")
v=ta.change(close)
tint=v>0 ? up : v<0 ? color.new(color.red, 50) : na
plot(v, color=tint, style=plot.style_columns)
plot(close, color=close>12 ? color.lime : color.black)`;
  const [item]=normalizeIndicators([{kind:'CUSTOM',id:'m',study:{source}}]);
  assert.ok(item);
  const config=indicatorConfig(item) as any;
  const rows=config.calc(bars);
  const color=(i:number,row:unknown)=>config.figures[i].styles({data:{current:row}}).color;
  assert.equal(color(0,rows[2]),'#0a141e');
  assert.equal(color(0,rows[4]),'#f2364580');
  assert.equal(color(1,rows[4]),'#000000');
  const live=config.calc([...bars.slice(0,4),bars[2]]);
  assert.equal(color(0,live[4]),'#0a141e');
  assert.equal(color(1,live[4]),'#00e676');
});

test('math helpers, hull, RGB inputs, named extrema and source options',()=>{
  assert.deepEqual(values('ta.highest(length=2)'),values('ta.highest(high,2)'));
  check(values('ta.hma(close,4)')[4]!,((2*44/3-13.8)+(2*(2*32/3-12.2)))/3);
  assert.deepEqual(values('math.avg(math.ceil(1.2),math.sign(-1),math.log10(100))'),[1,1,1,1,1]);
  assert.equal(program('c=input.color(color.rgb(255,0,0,100))\nplot(close,color=c)').plots[0].color,'#ff000000');
  assert.equal(compileStudy(macd).params[1].tooltip,'Период');
});

test('MA selector and grouped colour conditions work in pasted Pine',()=>{
  const src=`indicator("MA")
method=input.string("EMA", options=["EMA","SMA"])
ma=method=="EMA" ? ta.ema(close, 3) : ta.sma(close, 3)
plot(ma, color=(close>=ma ? (close>close[1] ? #00ff00 : color.blue) : color.red))`;
  assert.equal(compileStudy(src).calculate(bars)[1].v0,11);
  assert.equal(compileStudy(src,{method:'SMA'}).calculate(bars)[1].v0,undefined);
  assert.throws(()=>compileStudy(src,{method:'XYZ'}),/Строка 2/);
});

test('plot colour variables reject name collisions and invalid RGB components',()=>{
  for(const s of ['t=close>open?color.red:color.blue\nt=9','plot(close,color=color.rgb(1,2,256))','plot(close,color=color.new(color.red,-5))']){
    assert.throws(()=>program(s+'\nplot(close)'),/Строка/);
  }
});

test('unsupported syntax and invalid settings fail with a source line',()=>{
  for(const code of ['[a,b]=ta.macd(close,1,2,3)','[a,a,c]=ta.bb(close,2,2)','plot(ta.atr(0))','plot(ta.valuewhen(true,close,-1))','plot(ta.sma(close,length=2,length=3))','plot(ta.sma(close,bad=2))','plot(close,color=color.new(color.red,120))','plot(ta.macd(close,1,2,3))','plot(request.security(close))']){
    assert.throws(()=>program(code+'\nplot(close)'),/Строка 2/);
  }
  assert.throws(()=>compileStudy('indicator("T",timeframe="D")\nplot(close)'),/Строка 1/);
});
