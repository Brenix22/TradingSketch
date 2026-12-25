import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rsiOptions,calculateRsi} from '../src/rsi.ts';
import {normalizeIndicators} from '../src/indicators.mts';
const bars=(values:number[])=>values.map((close,i)=>({timestamp:i*60000,open:12-i,high:close+2,low:close-1,close,volume:i+1}));
const series=bars([10,11,12,11,13,12,14,15]);
test('Wilder RSI seeds with length changes and advances recursively',()=>{
  const a=calculateRsi(series,3,rsiOptions(),'1m');
  assert.equal(a[2].rsi,undefined);
  assert.ok(Math.abs(a[3].rsi!-200/3)<1e-8);
  assert.ok(Math.abs(a[4].rsi!-250/3)<1e-8);
  assert.equal(calculateRsi(series,3,rsiOptions({source:'open'}),'1m')[4].rsi,0);
});
test('smoothing, volume weights, standard deviation and disabled smoothing',()=>{
  for(const [ma,value] of [['SMA',75],['WMA',700/9],['VWMA',2050/27],['EMA',700/9],['RMA',75],['BB',75]] as const){
    const row=calculateRsi(series,3,rsiOptions({ma,period:2}),'1m')[4];
    assert.ok(Math.abs(row.ma!-value)<1e-7,ma+' '+row.ma);
    if(ma==='BB')assert.ok(Math.abs(row.upper!-275/3)<1e-7);
  }
  assert.equal(calculateRsi(series,3,rsiOptions({ma:'none'}),'1m')[6].ma,undefined);
});
test('higher timeframe holds confirmed values, no future candle leaks',()=>{
  const data=bars([1,2,3,4,3,2,3,4]);
  const opt=rsiOptions({interval:'2m',wait:true});
  const rows=calculateRsi(data,2,opt,'1m');
  assert.equal(rows[4].rsi,undefined);
  assert.equal(rows[5].rsi,50);
  assert.equal(rows[6].rsi,50);
  assert.equal(rows[7].rsi,75);
  const live={...opt,wait:false};
  const partial=calculateRsi(data,2,live,'1m');
  assert.ok(partial[6].rsi!>50&&partial[6].rsi!<75);
  assert.equal(partial[6].rsi,calculateRsi(data.slice(0,7),2,live,'1m')[6].rsi);
});
test('RSI settings restored independently and invalid values rejected',()=>{
  const [a,b]=normalizeIndicators([{id:'a',kind:'RSI',rsi:{period:9,source:'hl2',ma:'WMA'}},{id:'b',kind:'RSI',rsi:{period:-1,ma:'bad'}}]);
  assert.equal(a.rsi?.period,9);assert.equal(a.rsi?.source,'hl2');
  assert.equal(b.rsi?.period,14);assert.equal(b.rsi?.ma,'SMA');
});

test('incomplete higher candle with a missing middle bar cannot seed RSI',()=>{
  const data=bars([1,2,3,4,5,6,7,8,9]).filter((_,i)=>i!==1);
  const rows=calculateRsi(data,1,rsiOptions({interval:'3m'}),'1m');
  assert.equal(rows[4].rsi,undefined);
  assert.equal(rows[7].rsi,100);
});
test('divergence is only signalled after five confirmed bars to the right',()=>{
  const data=bars(Array.from({length:160},(_,i)=>100+8*Math.sin(i*.32)+Math.cos(i*.86)));
  data.forEach((bar,i)=>{bar.low=88-i*.1;bar.high=112+i*.1;});
  const opt=rsiOptions({divergence:true});
  const rows=calculateRsi(data,14,opt,'1m');
  const index=rows.findIndex(r=>r.signal);
  assert.ok(index>0);
  assert.equal(rows[index].signal!.to+5,index);
  assert.equal(calculateRsi(data.slice(0,index+1),14,opt,'1m',index*60000)[index].signal,undefined);
  assert.equal(calculateRsi(data,14,rsiOptions(),'1m').some(r=>r.signal),false);
});
