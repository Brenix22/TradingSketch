import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeIndicators,indicatorConfig,separatePanes} from '../src/indicators.mts';

test('Structure Mapper restores into the price pane, keeps filters and independent styles',()=>{
  const [first,second]=normalizeIndicators([
    {kind:'MAPPER',id:'primary',view:{ranges:{m:false}},mapper:{internal:false,breaks:'dash'}},
    {kind:'MAPPER',id:'secondary',length:3}
  ]);
  assert.ok(first&&second);
  assert.equal(first.length,5);
  assert.equal(first.mapper?.breaks,'dash');
  assert.equal(second.mapper?.internal,true);
  assert.equal(second.length,3);
  assert.deepEqual(separatePanes([first,second]),[]);
  assert.equal(indicatorConfig(first,'15m').visible,false);
  assert.equal(indicatorConfig(first,'1h').visible,true);
  assert.equal(indicatorConfig(second,'15m').paneId,'candle_pane');
});
