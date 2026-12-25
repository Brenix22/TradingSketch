import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeView,intervalPreset,shown} from '../src/indicator-view.ts';
import {normalizeIndicators,indicatorConfig} from '../src/indicators.mts';

test('timeframe filters use inclusive bounds, distinguish minutes and months, and respect hidden',()=>{
  const item={view:normalizeView({ranges:{m:[5,30],M:false}})};
  assert.deepEqual((['1m','5m','15m','30m','31m','1h','1M'] as const).map(tf=>shown(item,tf)),
    [false,true,true,true,false,true,false]);
  assert.equal(shown({...item,hidden:true},'5m'),false);
});
test('menu presets preserve exact custom interval and lower/higher groups',()=>{
  const visible=(mode:Parameters<typeof intervalPreset>[1])=>
    (['5m','2h','3h','1d','1M'] as const).map(tf=>shown({view:{ranges:intervalPreset('2h',mode)}},tf));
  assert.deepEqual(visible('all'),[true,true,true,true,true]);
  assert.deepEqual(visible('above'),[false,true,true,true,true]);
  assert.deepEqual(visible('below'),[true,true,false,false,false]);
  assert.deepEqual(visible('only'),[false,true,false,false,false]);
});
test('tab restore keeps per-instance options and applies them to chart configs',()=>{
  const study={source:'indicator("Two",overlay=true)\nplot(low)\nplot(high)'};
  const [a,b]=normalizeIndicators([{id:'first',kind:'CUSTOM',study,view:{muted:[0],layer:3,ranges:{h:false},pane:'own'}},
    {id:'other',kind:'CUSTOM',study}]);
  const first=indicatorConfig(a,'1h');
  assert.equal(first.paneId,'pane-first');assert.equal(first.zLevel,3);
  assert.equal(first.visible,false);assert.equal(first.figures?.[0].key,'v1');
  assert.equal(indicatorConfig(b,'1h').visible,true);assert.equal(indicatorConfig(b).figures?.length,2);
});
test('interval presets compare custom timeframes across overlapping units',()=>{
  const higher={view:{ranges:intervalPreset('90m','above')}};
  assert.equal(shown(higher,'1h'),false);
  assert.equal(shown(higher,'2h'),true);
  const lower={view:{ranges:intervalPreset('2w','below')}};
  assert.equal(shown(lower,'14d'),true);
  assert.equal(shown(lower,'15d'),false);
});
test('corrupt view options do not hide the study or alter valid settings',()=>{
  assert.deepEqual(normalizeView({layer:'x',ranges:{m:[99,0],h:'no',w:[1,2]},values:false,side:'top',digits:-1}),{ranges:{w:[1,2]},values:false});
});

test('pane placement and collapsed height survive workspace normalization',()=>{
  const view={paneHeight:154,collapsed:true,order:-1};
  const item={id:'volume-bars',kind:'VOL',length:0,color:'#92d2cc',view};
  assert.deepEqual(normalizeIndicators([item])[0].view,view);
  for(const paneHeight of [0,-5,2.4,Infinity,999999,'150']){
    assert.deepEqual(normalizeView({paneHeight,collapsed:'yes',order:0}),{order:0});
  }
});
