import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileStudy} from '../src/study.ts';

const candles=(prices:number[])=>prices.map((v,i)=>({open:v,high:v,low:v,close:v,timestamp:i*60000}));
const header='indicator("Swing", overlay=true, max_labels_count=500, max_lines_count=500)\n';
test('drawing declarations validate actual limits and work without plots',()=>{
  assert.throws(()=>compileStudy(header.replace('500','501')+'plot(close)'),/Строка 1/);
  const study=compileStudy(header.replaceAll('500','2')+'label.new(bar_index, high, "A")\nline.new(bar_index,low,bar_index+1,low)');
  const {drawings}=study.evaluate(candles([5,4,3,2,1]));
  assert.deepEqual([...drawings!.labels.values()].map(l=>l.x),[3,4]);
  assert.deepEqual([...drawings!.lines.values()].map(l=>l.y),[2,1]);
});
test('pivots appear on the confirmation bar, keep the rightmost tie and reset on changed bars',()=>{
  const study=compileStudy(header+'plot(ta.pivothigh(high,2,1))\nplot(ta.pivotlow(1,1))');
  assert.deepEqual(study.calculate(candles([1,2,5,5,3,4])),[{},{},{},{},{v0:5},{v1:3}]);
  // The new high invalidates the peak. The second equal low is now followed by a higher low.
  assert.deepEqual(study.calculate(candles([1,2,5,5,6])),[{},{},{},{},{v1:5}]);
});
const code=header+[
  'col=input.color(color.red,"Line",group="Details")',
  'mode=input.string("Solid","Style",options=["Solid","Dash"])',
  'stroke=mode=="Solid" ? line.style_solid : line.style_dashed',
  'top=ta.pivothigh(high,1,1)',
  'var line mark=na',
  'var float level=na',
  'var bool crossed=false',
  'if not na(top)',
  '    level := top',
  '    crossed := false',
  '    if not na(mark)',
  '        line.delete(mark)',
  '    mark := line.new(bar_index-1, level, bar_index, level, extend=extend.right, color=col, style=stroke)',
  'rise = not na(level) and not crossed and close > level and close[1] <= level',
  'if rise',
  '    crossed := true',
  '    label.new(bar_index,level,"Up",color=col,style=label.style_label_down)',
  'else',
  '    if not na(top)',
  '        label.new(bar_index-1,top,"Swing")',
  'alertcondition(rise and not crossed[1],"Cross","Up")'
].join('\n');
test('the last swing replaces its predecessor and each break fires once',()=>{
  const study=compileStudy(code,{col:'#abcdef',mode:'Dash'});
  const {drawings,rows}=study.evaluate(candles([1,3,2,4,5,6,2,7,8]));
  const lines=[...drawings!.lines.values()];
  assert.equal(lines.length,1);
  assert.deepEqual(lines[0],{x:5,y:6,end:6,price:6,extend:true,color:'#abcdef',width:1,style:'line.style_dashed'});
  assert.deepEqual([...drawings!.labels.values()].map(l=>[l.x,l.text]),[[1,'Swing'],[3,'Up'],[5,'Swing'],[7,'Up']]);
  assert.deepEqual(rows.flatMap((r,i)=>r.signal0?[i]:[]),[3,7]);
  assert.equal(study.conditions[0].title,'Cross');
});
test('a live tick can retract a provisional break without leaving stale markers',()=>{
  const study=compileStudy(code);
  for(const [v,count] of [[4,2],[2,1],[4,2]]){
    const {drawings}=study.evaluate(candles([1,3,2,v]));
    assert.equal(drawings!.labels.size,count);
    assert.equal(drawings!.lines.size,1);
  }
});
test('invalid input options and incomplete blocks identify the offending line',()=>{
  assert.throws(()=>compileStudy(code,{mode:'Other'}),/Строка 3/);
  assert.throws(()=>compileStudy(code,{col:'invalid'}),/Строка 2/);
  assert.throws(()=>compileStudy(header+'if true'),/Строка 2/);
  assert.throws(()=>compileStudy(header+'if true\n    label.new(bar_index,missing,"?")'),/Строка 3/);
});
