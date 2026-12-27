import type {Preferences} from './preferences.ts';
import {readList} from './watchlist-model.ts';

export function profileStorage(storage:Preferences,uid:string):Preferences {
  const prefix='ts.user.'+encodeURIComponent(uid)+':';
  const scoped:Preferences={
    getItem:key=>storage.getItem(prefix+key),
    setItem:(key,value)=>storage.setItem(prefix+key,value),
    removeItem:key=>storage.removeItem(prefix+key)
  };
  if(!scoped.getItem('initialized')){
    const defaults:Record<string,string>={source:'binance',symbol:'BTCUSDT',interval:'4h',
      'chart-indicators':'[]','drawing-favorites':'[]','watchlist-membership':'{"sections":[],"visible":[]}'};
    for(const [key,value] of Object.entries(defaults)) if(scoped.getItem(key)===null) scoped.setItem(key,value);
    scoped.setItem('initialized','1');
  }
  return scoped;
}

export function loginInstrument(store:Preferences) {
  try {
    const state=readList([],JSON.parse(store.getItem('watchlist-membership')??'null'));
    return state.sections.flatMap(section=>section.symbols).find(id=>state.visible.includes(id))??'binance:BTCUSDT';
  } catch { return 'binance:BTCUSDT'; }
}
