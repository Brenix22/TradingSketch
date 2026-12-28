import { translate as uiText, phrase as uiPhrase } from './i18n.ts';
import { drawingRecord } from './drawing-record.ts';
import type { Drawing, DrawingBatch, MarketApi, Instrument } from './model.ts';
import {
  drawingSyncKey, mergeSyncRecords, parseDrawingSyncKey, syncChanges, syncedPreference, validateSyncSnapshot,
  type SyncProfile, type SyncRecords, type SyncSnapshot, type SyncTransport
} from './sync-model.ts';

export type SyncStorage=Omit<Storage,'clear'> & {accountId?:string};
const checkpointKey = 'sync-checkpoint';
type Checkpoint = { account: string; snapshot: SyncSnapshot };
const empty = (): SyncRecords => Object.create(null);

export async function localWorkspace(api: MarketApi, storage: SyncStorage): Promise<SyncRecords> {
  if (!api.drawingInstruments) throw Error(uiText('Хранилище рисунков не поддерживает синхронизацию.'));
  const records = empty();
  for (const instrument of await api.drawingInstruments()) {
    for (const drawing of await api.drawings(instrument)) records[drawingSyncKey(instrument,drawing.id)] = drawingRecord(drawing);
  }
  for (let index = 0, count=storage.length; index < count; index++) {
    const key = storage.key(index);
    if (!key || !syncedPreference(key)) continue;
    const value = storage.getItem(key);
    if (value !== null) records['pref/' + key] = value;
  }
  return records;
}

async function applyWorkspace(api: MarketApi, storage: SyncStorage, records: SyncRecords, changed: string[]) {
  const batches = new Map<Instrument,DrawingBatch>();
  const preferences: string[] = [];
  for (const key of changed) {
    if (key.startsWith('pref/')) {
      preferences.push(key);
      continue;
    }
    const address = parseDrawingSyncKey(key);
    if (!address) throw Error(uiText('Некорректный ключ рисунка.'));
    const [instrument,id] = address;
    const batch = batches.get(instrument) ?? { upserts:[],removals:[] };
    if (records[key] === undefined) batch.removals.push(id);
    else batch.upserts.push(JSON.parse(records[key]) as Drawing);
    batches.set(instrument,batch);
  }
  for (const [instrument,batch] of batches) await api.applyDrawings(instrument,batch);
  for (const key of preferences) {
    const value = records[key];
    if (value === undefined) storage.removeItem(key.slice(5));
    else storage.setItem(key.slice(5),value);
  }
}

export async function syncWorkspace(api: MarketApi, transport: SyncTransport, storage: SyncStorage,
  options: { apply: boolean; auto?:boolean; canApply?:()=>boolean; connect?: boolean; conflict?: { side:'local' | 'remote'; revision:number } }) {
  const account = await transport.profile();
  if (!account) return { state:'signed-out' } as const;
  if(storage.accountId && storage.accountId!==account.id)return {state:'different-account',account} as const;
  const saved = storage.getItem(checkpointKey);
  const checkpoint = saved ? JSON.parse(saved) as Checkpoint : undefined;
  if (checkpoint && checkpoint.account !== account.id) return { state:'different-account',account } as const;
  if ((!checkpoint || (storage.accountId && checkpoint.snapshot.revision===0)) && !options.connect && !options.conflict) return { state:'unlinked',account } as const;
  const base = checkpoint ? validateSyncSnapshot(checkpoint.snapshot).records : empty();
  // Bind the profile before the initial upload, so a failed upload cannot be retried under another account.
  if (!checkpoint) storage.setItem(checkpointKey, JSON.stringify({account:account.id,snapshot:{revision:0,records:base}}));
  const remote = validateSyncSnapshot(await transport.download(account.id));
  if(checkpoint && remote.revision<checkpoint.snapshot.revision)return {state:'retry',account} as const;
  const local = await localWorkspace(api,storage);
  const choice = options.conflict?.revision === remote.revision ? options.conflict.side : undefined;
  const { records, conflicts } = mergeSyncRecords(base,local,remote.records,choice);
  const unresolved=new Set(choice?[]:conflicts);
  if (!options.auto && unresolved.size) return { state:'conflict',account,conflicts,revision:remote.revision } as const;
  // Do not upload or apply a disputed record. Keep its three-way base for explicit resolution.
  for(const key of unresolved){
    if(remote.records[key]===undefined)delete records[key];else records[key]=remote.records[key];
  }
  const incoming = syncChanges(local,records).filter(key=>!unresolved.has(key));
  const outgoing = syncChanges(remote.records,records);
  // Never apply against a server version which is known to have moved.
  if(outgoing.length && syncChanges(local,await localWorkspace(api,storage)).length)return {state:'retry',account} as const;
  const confirmed = outgoing.length ? await transport.upload(account.id,{revision:remote.revision,records}) : remote;
  if (!confirmed) return { state:'retry',account } as const;
  if (incoming.length) {
    // Record acknowledged writes before checking for concurrent local edits.
    // A retry must compare a new deletion against the uploaded record, not
    // the older base where that record never existed.
    if (outgoing.length) {
      const applied = Object.assign(empty(),base);
      for (const key of outgoing) {
        if (records[key] === undefined) delete applied[key];
        else applied[key] = records[key];
      }
      storage.setItem(checkpointKey,JSON.stringify({
        account:account.id,snapshot:{revision:confirmed.revision,records:applied}
      } satisfies Checkpoint));
    }
    if (!options.apply || options.canApply?.()===false) {
      return { state:'incoming',account,count:incoming.length } as const;
    }
    const current = await localWorkspace(api,storage);
    if (syncChanges(local,current).length || options.canApply?.()===false) return { state:'retry',account } as const;
    await applyWorkspace(api,storage,records,incoming);
  }
  if(unresolved.size){
    const applied=Object.assign(empty(),confirmed.records);
    for(const key of unresolved){
      if(base[key]===undefined)delete applied[key];else applied[key]=base[key];
    }
    storage.setItem(checkpointKey,JSON.stringify({account:account.id,snapshot:{revision:confirmed.revision,records:applied}} satisfies Checkpoint));
    if(!incoming.length)return {state:'conflict',account,conflicts,revision:confirmed.revision} as const;
  }else storage.setItem(checkpointKey,JSON.stringify({account:account.id,snapshot:confirmed} satisfies Checkpoint));
  return { state:'current',account,reload:incoming.length > 0 } as const;
}

export function connectWebSync(origin: string, fetcher: typeof fetch = fetch): SyncTransport & { createCode(): Promise<string> } {
  const base = new URL('/api/sync/',origin);
  async function request<T>(path:string, method = 'GET', body?: unknown, account?: string): Promise<T> {
    const result = await fetcher(new URL(path,base),{
      method, credentials:'same-origin', cache:'no-store', signal:AbortSignal.timeout(10000),
      ...(body === undefined ? {} : {body:JSON.stringify(body)}),
      headers:{...(body === undefined ? {} : {'Content-Type':'application/json'}),
        ...(account ? {'X-Market-Lens-Account':account} : {})}
    });
    if (!result.ok) throw Error(uiPhrase`Синхронизация недоступна (HTTP ${result.status}).`);
    return await result.json() as T;
  }
  return {
    profile:()=>request<SyncProfile | null>('profile'),
    download:account=>request('workspace','GET',undefined,account),
    upload:(account,snapshot)=>request('workspace','PUT',snapshot,account),
    async openLogin() { location.assign(new URL('login',base)); },
    logout:()=>request('logout','POST',{}),
    createCode:()=>request('device-code','POST',{})
  };
}
