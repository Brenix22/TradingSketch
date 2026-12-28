import {syncedPreference} from './sync-model.ts';
import type {Preferences} from './preferences.ts';
import {readList} from './watchlist-model.ts';


function profilePrefix(uid:string){
  if(!uid)throw Error('Missing account');
  return 'ts.user.'+encodeURIComponent(uid)+':';
}

// Enumerate only the active account. Never expose the root keyspace to a sync transport.
export function accountStorage(storage:Storage,uid:string){
  const prefix=profilePrefix(uid);
  const keys:string[]=[];
  function refresh(){
  keys.length=0;
  for(let i=0;i<storage.length;i++){
    const key=storage.key(i);
    if(key?.startsWith(prefix))keys.push(key.slice(prefix.length));
  }
  }
  refresh();
  return {
    accountId:uid,
    get length(){refresh();return keys.length},
    key:(i:number)=>keys[i]??null,
    getItem:(key:string)=>storage.getItem(prefix+key),
    setItem(key:string,value:string){
      storage.setItem(prefix+key,value);
      if(!keys.includes(key))keys.push(key);
    },
    removeItem(key:string){
      storage.removeItem(prefix+key);
      const i=keys.indexOf(key);if(i>=0)keys.splice(i,1);
    }
  };
}

export function profileStorage(storage:Preferences,uid:string):Preferences {
  return scopedStorage(storage,profilePrefix(uid));
}

export function guestStorage(storage:Preferences,separate=false):Preferences {
  if(separate)return scopedStorage(storage,'ts.guest:');
  // Old browsers can have chart tabs without ever saving the implicit stock lists.
  if(!storage.getItem('guest-tools-v2')){
    const list=storage.getItem('watchlist-membership');
    const favorites=storage.getItem('drawing-favorites');
    const stock=['BTCUSDT','ETHUSDT','SOLUSDT','SPYUSDT','CLUSDT'].map(s=>'binance:'+s);
    const oldTools=['longPosition','shortPosition','horizontalRay','level','parallelChannel','zone','verticalLine','fibChannel','path','trend','marker','note'];
    try {
      if(list){
        const state=readList([],JSON.parse(list));
        if(state.sections.every(s=>s.id.startsWith('group-')) && JSON.stringify(state.visible)===JSON.stringify(stock) &&
          JSON.stringify(state.sections.flatMap(s=>s.symbols))===JSON.stringify(stock)){
          storage.setItem('legacy-guest-watchlist',list);
          storage.removeItem('watchlist-membership');
        }
      }
      if(favorites && JSON.stringify(JSON.parse(favorites))===JSON.stringify(oldTools)){
        storage.setItem('legacy-guest-favorites',favorites);
        storage.removeItem('drawing-favorites');
      }
      const last=storage.getItem('drawing-last:zone');
      if(last && JSON.parse(last)?.style?.fill?.toLowerCase()==='#ffeb3b'){
        storage.setItem('legacy-guest-zone',last);
        storage.removeItem('drawing-last:zone');
      }
    }catch{ /* Keep unreadable settings intact. */ }
    storage.setItem('guest-tools-v2','1');
  }
  seed(storage);
  return storage;
}

function scopedStorage(storage:Preferences,prefix:string):Preferences {
  function change(key:string,value:string|null){
    if(storage.getItem(prefix+key)===value)return;
    if(value===null)storage.removeItem(prefix+key);else storage.setItem(prefix+key,value);
    if(typeof window!=='undefined' && prefix.startsWith('ts.user.') && syncedPreference(key))window.dispatchEvent(new Event('ts-workspace-change'));
  }
  const scoped:Preferences={
    getItem:key=>storage.getItem(prefix+key),
    setItem:(key,value)=>change(key,value),
    removeItem:key=>change(key,null)
  };
  seed(scoped);
  if(!scoped.getItem('initialized')) scoped.setItem('initialized','1');
  return scoped;
}

function seed(scoped:Preferences){
    const defaults:Record<string,string>={source:'binance',symbol:'BTCUSDT',interval:'4h',
      'interval-favorites':'[]','study-favorites':'[]','drawing-snap':'off','show-ma-20':'false','chart-indicators':'[]','drawing-favorites':'[]','watchlist-membership':'{"sections":[],"visible":[]}'};
    for(const [key,value] of Object.entries(defaults)) if(scoped.getItem(key)===null) scoped.setItem(key,value);
}

export function loginInstrument(store:Preferences) {
  try {
    const state=readList([],JSON.parse(store.getItem('watchlist-membership')??'null'));
    return state.sections.flatMap(section=>section.symbols).find(id=>state.visible.includes(id))??'binance:BTCUSDT';
  } catch { return 'binance:BTCUSDT'; }
}
