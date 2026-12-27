import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TOOLS} from '../src/model.ts';
import {usePreferences} from '../src/preferences.ts';
import {guestStorage,profileStorage} from '../src/web-profile.ts';
import {lastStyle} from '../src/template-model.ts';
import {validDrawingSettings} from '../src/drawing-settings.ts';

test('legacy guest tabs and new accounts start with independent tool presets',()=>{
  const data=new Map([['symbol','BTCUSDT'],['workspace-chart-tabs','{}'],['guest-defaults-v1','1']]);
  const local={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)};
  const owner=profileStorage(local,'owner');
  for(const kind of TOOLS)owner.setItem('drawing-last:'+kind,JSON.stringify({style:{fill:'#ffeb3b'}}));
  for(const store of [guestStorage(local),guestStorage(local,true),profileStorage(local,'new')]){
    usePreferences(store);
    assert.equal(store.getItem('drawing-favorites'),'[]');
    assert.deepEqual(JSON.parse(store.getItem('watchlist-membership')!),{sections:[],visible:[]});
    for(const kind of TOOLS){
      const style=lastStyle(kind).style!;
      assert.ok(validDrawingSettings(style),kind);
      assert.notEqual(style.fill,'#ffeb3b',kind);
    }
    assert.equal(lastStyle('zone').style!.fill,'#9c27b0');
    assert.equal(lastStyle('zone').style!.zone!.middle,false);
    assert.deepEqual(lastStyle('fibRetracement').style!.fib!.levels.filter(x=>x.enabled).map(x=>x.ratio),[0,.236,.382,.5,.618,.786,1,1.618,2.618,3.618,4.236]);
  }
  usePreferences(owner);
  assert.equal(lastStyle('zone').style!.fill,'#ffeb3b');
  usePreferences(undefined);
  console.log(TOOLS.length,'tools checked');
});
