import {test} from 'node:test';
import assert from 'node:assert/strict';
import {calculateStructure,mapperOptions,type MapperOptions} from '../src/structure-mapper.ts';

const bars=(series:number[])=>series.map((v,i)=>({open:v,high:v+1,low:v-1,close:v,timestamp:i*60000}));
const points=(values:number[],opt:Partial<MapperOptions>={},length=5,closed=values.length)=>
  calculateStructure(bars(values),length,mapperOptions({internal:false,...opt}),closed).flatMap(row=>row.points??[]);
const up=[12,11,8,11,15,12,10,12,18,14,12];

test('a rejected reversal preserves the recovery structure in both directions',()=>{
  const series=[...up,10,7,9,12,10,9,12,14,11,10,13,16,13,12,15,19,17,14];
  for(const mirror of [false,true]){
    const data=mirror?series.map(v=>30-v):series;
    const result=points(data,{internal:true});
    assert.deepEqual(result.filter(p=>!p.inner),points(data));
    const inner=result.filter(p=>p.inner);
    assert.deepEqual(inner.map(p=>p.index),[14,16,18,20,22]);
    assert.equal(inner[0].label,mirror?'HL':'LH');
    assert.equal(inner[0].breakIndex,18);
    assert.equal(inner[0].breakLabel,'mbos');
    assert.equal(inner[2].label,mirror?'LL':'HH');
  }
});

test('a swing correction does not get a duplicate internal marker',()=>{
  const result=points(up,{internal:true});
  assert.deepEqual(result.filter(p=>p.index===6).map(p=>p.label),['HL']);
});

test('a continuation wick can itself be the protected low once confirmed',()=>{
  const data=bars([10,8,6,9,13,11,10,9,12,16,12,11]);
  data[7].high=15;
  const marks=(n:number)=>calculateStructure(data.slice(0,n),5,mapperOptions({internal:false})).flatMap(r=>r.points??[]);
  assert.equal(marks(9).some(p=>p.index===7),false);
  assert.equal(marks(10).find(p=>p.index===7)?.label,'HL');
});

test('a wick next to the previous extreme cannot block the next valid correction',()=>{
  const data=bars([8,10,14,9,6,10,8,9,11,9,7,4,8,9]);
  data[4].high=13;
  data[5].high=12.5;
  const marks=calculateStructure(data,5,mapperOptions({internal:false})).flatMap(r=>r.points??[]);
  assert.equal(marks.find(p=>p.index===8)?.label,'LH');
});

test('confirmed 3/5 bar extrema use actual wick prices without the unfinished bar',()=>{
  assert.equal(points(up.slice(0,5),{},5,4).length,0);
  assert.equal(points(up.slice(0,5))[0].value,7);
  assert.equal(points([11,8,11],{},3)[0].index,1);
  assert.deepEqual(points(up).map(p=>[p.index,p.value,p.label]),[
    [2,7,'HL'],[4,16,'HH'],[6,9,'HL'],[8,19,'HH']
  ]);
});
test('equal adjacent extremes favor the first candle, no pivots on a flat chart',()=>{
  assert.equal(points([11,10,8,8,10,11])[0].index,2);
  assert.equal(points([10,10,10,10,10,10],{internal:true}).length,0);
});
test('only the deepest correction becomes HL after a higher wick, never a premature local low',()=>{
  const correction=[12,11,8,11,17,14,11,14,15,12,10,12];
  const highs=(v:number[])=>points(v).filter(p=>p.label==='HL').map(p=>p.index);
  assert.deepEqual(highs(correction),[2]);
  assert.deepEqual(highs([...correction,19]),[2,10]);
  assert.deepEqual(points([...correction,19],{},5,12).filter(p=>p.label==='HL').map(p=>p.index),[2]);
});
test('break uses a wick, no break on equality, failed reversal records the return',()=>{
  const series=[...up,10,10,8.5,11,14,19];
  const data=bars(series);
  data[13].close=9.5;
  const levels=calculateStructure(data,5,mapperOptions({internal:false})).flatMap(r=>r.points??[]);
  assert.equal(levels.find(p=>p.index===6)?.breakIndex,13);
  assert.equal(levels.find(p=>p.index===6)?.breakLabel,'bos');
  assert.equal(levels.find(p=>p.index===8)?.breakIndex,16);
  assert.equal(levels.some(p=>p.index===13),false);
});
test('a later reversal is still detected after the first break was rejected',()=>{
  const series=[...up,10,10,8.5,11,14,19,14,11,7,10,14,9,6,9,12];
  assert.deepEqual(points(series).slice(-3).map(p=>p.label),['LL','LH','LL']);
});
test('three alternating elements validate a bearish reversal',()=>{
  const series=[...up,10,8,10,14,9,6,9,12];
  assert.deepEqual(points(series).slice(-3).map(p=>p.label),['LL','LH','LL']);
});
test('internal analysis is optional, starts anew after a swing and keeps main points intact',()=>{
  const data=[...up,13,16,14,12,13,15,14,11,14,15];
  const outer=points(data);
  const all=points(data,{internal:true});
  assert.deepEqual(all.filter(p=>!p.inner),outer);
  assert.ok(all.some(p=>p.inner&&p.bull&&p.label==='LL'));
});
test('all loaded swings survive old depth settings, history prepends and live appends',()=>{
  const saved={internal:false,depth:50};
  const series=Array.from({length:8100},(_,i)=>i+[0,5,0,-5][i%4]);
  const recent=points(series.slice(-400),saved);
  const full=points(series,saved);
  assert.ok(full.length>500);
  assert.ok(full[0].index<10);
  assert.deepEqual(full.slice(-20),recent.slice(-20).map(p=>({...p,index:p.index+7700})));
  assert.deepEqual(points([...series,8100],saved).slice(0,100),full.slice(0,100));
});

test('mapper normalizes saved settings independently',()=>{
  const a=mapperOptions({size:-1,colors:['#ffffff00','oops'],internal:false});
  assert.deepEqual(a.colors.slice(0,2),['#ffffff00','#b00020']);
  assert.equal(a.internal,false);
  assert.equal('depth' in a,false);
  assert.equal(a.size,3);
  a.colors[2]='#000000';
  assert.notEqual(a.colors[2],mapperOptions().colors[2]);
});
