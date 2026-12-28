import type {MarketApi} from './model.ts';
import {localWorkspace,type SyncStorage} from './sync-client.ts';
import {syncChanges, validateSyncSnapshot} from './sync-model.ts';
import {accountStorage} from './web-profile.ts';

// The saved drawings and preferences are the durable outbox. Rebuild the delta on
// demand so edits made offline survive restarts without a second copy of the data.
export async function inspectLocalData(api:MarketApi,storage:SyncStorage){
  if(!storage.accountId)throw Error('Missing account');
  const raw=storage.getItem('sync-checkpoint');
  const checkpoint=raw?JSON.parse(raw):null;
  if(checkpoint && checkpoint.account!==storage.accountId)throw Error('Profile mismatch');
  const base=checkpoint?validateSyncSnapshot(checkpoint.snapshot).records:{};
  const records=await localWorkspace(api,storage);
  const keys=Object.keys(records);
  const drawings=keys.filter(k=>k.startsWith('drawing/'));
  const pending=syncChanges(base,records);
  return {
    drawings:drawings.length,
    instruments:new Set(drawings.map(k=>k.split('/')[1])).size,
    preferences:keys.length-drawings.length,
    pending:pending.length,
    deletions:pending.filter(k=>records[k]===undefined).length,
    backup:{format:'TradingSketch',version:1,created:new Date().toISOString(),records}
  };
}

let read:((uid:string)=>ReturnType<typeof inspectLocalData>)|undefined;
export function bindLocalData(uid:string,api:MarketApi,drain:()=>Promise<void>){
  read=async requested=>{
    if(requested!==uid)throw Error('Profile mismatch');
    await drain();
    return inspectLocalData(api,accountStorage(localStorage,uid));
  };
}
export function localData(uid:string){
  if(!read)throw Error('Storage unavailable');
  return read(uid);
}
