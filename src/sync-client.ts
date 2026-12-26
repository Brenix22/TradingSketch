import { translate as uiText, phrase as uiPhrase } from './i18n.ts';
import { drawingRecord } from './drawing-record.ts';
import type { Drawing, DrawingBatch, MarketApi, Instrument } from './model.ts';
import {
  drawingSyncKey, mergeSyncRecords, parseDrawingSyncKey, syncChanges, syncedPreference, validateSyncSnapshot,
  type SyncProfile, type SyncRecords, type SyncSnapshot, type SyncTransport
} from './sync-model.ts';

const checkpointKey = 'sync-checkpoint';
type Checkpoint = { account: string; snapshot: SyncSnapshot };
const empty = (): SyncRecords => Object.create(null);

async function localWorkspace(api: MarketApi, storage: Storage): Promise<SyncRecords> {
  if (!api.drawingInstruments) throw Error(uiText('Хранилище рисунков не поддерживает синхронизацию.'));
  const records = empty();
  for (const instrument of await api.drawingInstruments()) {
    for (const drawing of await api.drawings(instrument)) records[drawingSyncKey(instrument,drawing.id)] = drawingRecord(drawing);
  }
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key || !syncedPreference(key)) continue;
    const value = storage.getItem(key);
    if (value !== null) records['pref/' + key] = value;
  }
  return records;
}

async function applyWorkspace(api: MarketApi, storage: Storage, records: SyncRecords, changed: string[]) {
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

export async function syncWorkspace(api: MarketApi, transport: SyncTransport, storage: Storage,
  options: { apply: boolean; connect?: boolean; conflict?: { side:'local' | 'remote'; revision:number } }) {
  const account = await transport.profile();
  if (!account) return { state:'signed-out' } as const;
  const saved = storage.getItem(checkpointKey);
  const checkpoint = saved ? JSON.parse(saved) as Checkpoint : undefined;
  if (checkpoint && checkpoint.account !== account.id) return { state:'different-account',account } as const;
  if (!checkpoint && !options.connect) return { state:'unlinked',account } as const;
  const base = checkpoint ? validateSyncSnapshot(checkpoint.snapshot).records : empty();
  // Bind the profile before the initial upload, so a failed upload cannot be retried under another account.
  if (!checkpoint) storage.setItem(checkpointKey, JSON.stringify({account:account.id,snapshot:{revision:0,records:base}}));
  const remote = validateSyncSnapshot(await transport.download(account.id));
  const local = await localWorkspace(api,storage);
  const choice = options.conflict?.revision === remote.revision ? options.conflict.side : undefined;
  const { records, conflicts } = mergeSyncRecords(base,local,remote.records,choice);
  if (conflicts.length && !choice) return { state:'conflict',account,conflicts,revision:remote.revision } as const;
  const incoming = syncChanges(local,records);
  const outgoing = syncChanges(remote.records,records);
  // Never apply against a server version which is known to have moved.
  const confirmed = outgoing.length ? await transport.upload(account.id,{revision:remote.revision,records}) : remote;
  if (!confirmed) return { state:'retry',account } as const;
  if (incoming.length && !options.apply) {
    // Independent edits made offline can upload now. Keep the older base for
    // the incoming records until the user applies them to the open workspace.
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
    return { state:'incoming',account,count:incoming.length } as const;
  }
  if (incoming.length) {
    const current = await localWorkspace(api,storage);
    if (syncChanges(local,current).length) return { state:'retry',account } as const;
    await applyWorkspace(api,storage,records,incoming);
  }
  storage.setItem(checkpointKey,JSON.stringify({account:account.id,snapshot:confirmed} satisfies Checkpoint));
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
