import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { serveSync } from '../cloud/sync-worker.ts';
import { syncWorkspace } from '../src/sync-client.ts';
import type { Drawing, DrawingBatch, Instrument, MarketApi } from '../src/model.ts';
import type { SyncSnapshot, SyncTransport } from '../src/sync-model.ts';

const instrument: Instrument = 'binance:BTCUSDT';
const draw = (id: string, value: number): Drawing => ({
  id, kind:'level', text:'Уровень', anchors:[{timestamp:Date.UTC(2026,0,1),value}]
});

function device() {
  const rows = new Map<string,Drawing>();
  const values = new Map<string,string>();
  const storage = {
    get length() { return values.size; },
    getItem:key=>values.get(key)??null,
    setItem:(key,value)=>{ values.set(key,value); },
    removeItem:key=>{ values.delete(key); },
    key:index=>[...values.keys()][index]??null,
    clear:()=>values.clear()
  } satisfies Storage;
  const api = {
    drawingInstruments:async()=>rows.size ? [instrument] : [],
    drawings:async()=>[...rows.values()],
    applyDrawings:async (_instrument:Instrument,batch:DrawingBatch)=>{
      for (const id of batch.removals) rows.delete(id);
      for (const drawing of batch.upserts) rows.set(drawing.id,drawing);
    }
  } as unknown as MarketApi;
  return { rows, storage, api };
}

function cloud() {
  let version: SyncSnapshot = { revision:0,records:{} };
  let reachable = true, id = 'alice', race = false;
  const transport: SyncTransport = {
    async profile() { if (!reachable) throw Error('offline'); return {id,email:id+'@example.com'}; },
    async download() { return structuredClone(version); },
    async upload(_account,change) {
      if (race || change.revision !== version.revision) return null;
      version = {revision:version.revision+1,records:structuredClone(change.records)};
      return structuredClone(version);
    },
    async openLogin() {}, async logout() {}
  };
  return {transport, online(value:boolean){reachable=value;}, switchTo:(account:string)=>{id=account;},
    setRace:()=>{race=true;}, version:()=>version};
}

test('synced devices keep independent edits, delete records and preserve local work offline', async () => {
  const a = device(), b = device(), server = cloud();
  const sync = (client:typeof a, apply = false, connect = false) => syncWorkspace(client.api,server.transport,client.storage,{apply,connect});
  a.rows.set('first',draw('first',100));
  a.storage.setItem('named-workspaces-v1','[{"name":"Swing"}]');
  a.storage.setItem('local-data-only','discard');
  assert.equal((await sync(a)).state,'unlinked');
  assert.equal((await sync(a,true,true)).state,'current');
  assert.equal((await sync(b,true,true)).state,'current');
  assert.deepEqual(b.rows.get('first'),a.rows.get('first'));
  assert.equal(b.storage.getItem('named-workspaces-v1'),a.storage.getItem('named-workspaces-v1'));
  assert.equal(b.storage.getItem('local-data-only'),null);
  server.online(false);
  a.rows.set('first',draw('first',115));
  await assert.rejects(sync(a),/offline/);
  assert.equal(a.rows.get('first')!.anchors[0].value,115);
  b.rows.set('second',draw('second',120));
  server.online(true);
  assert.equal((await sync(a)).state,'current');
  assert.equal((await sync(b)).state,'incoming');
  assert.ok(Object.keys(server.version().records).some(key=>key.endsWith('/second')));
  b.rows.set('second',draw('second',126));
  assert.equal((await sync(b)).state,'incoming');
  assert.equal((await sync(b,true)).state,'current');
  assert.equal((await sync(a,true)).state,'current');
  assert.equal(a.rows.size,2);
  b.rows.delete('first');
  assert.equal((await sync(b)).state,'current');
  assert.equal((await sync(a,true)).state,'current');
  assert.equal(a.rows.has('first'),false);
});

test('conflicts require a choice for the reviewed revision and another account cannot upload local data', async () => {
  const a = device(), b = device(), server = cloud();
  const sync = (client:typeof a, options:{ apply:boolean; connect?:boolean; conflict?:{side:'local' | 'remote';revision:number} }) =>
    syncWorkspace(client.api,server.transport,client.storage,options);
  a.rows.set('id',draw('id',100));
  await sync(a,{connect:true,apply:true});
  await sync(b,{connect:true,apply:true});
  a.rows.set('id',draw('id',111)); b.rows.set('id',draw('id',121));
  await sync(a,{apply:false});
  const conflict = await sync(b,{apply:false});
  assert.equal(conflict.state,'conflict');
  if (conflict.state !== 'conflict') assert.fail();
  assert.equal((await sync(b,{apply:true,conflict:{side:'local',revision:0}})).state,'conflict');
  assert.equal((await sync(b,{apply:true,conflict:{side:'remote',revision:conflict.revision}})).state,'current');
  assert.equal(b.rows.get('id')!.anchors[0].value,111);
  server.switchTo('bob');
  b.rows.set('id',draw('id',150));
  assert.equal((await sync(b,{apply:true,connect:true})).state,'different-account');
  assert.equal(b.rows.get('id')!.anchors[0].value,150);
});

test('an upload refused after a concurrent write leaves the local checkpoint and edits intact', async () => {
  const a = device(), server = cloud();
  await syncWorkspace(a.api,server.transport,a.storage,{apply:true,connect:true});
  const previous = a.storage.getItem('sync-checkpoint');
  a.rows.set('id',draw('id',120));
  server.setRace();
  assert.equal((await syncWorkspace(a.api,server.transport,a.storage,{apply:false})).state,'retry');
  assert.equal(a.storage.getItem('sync-checkpoint'),previous);
  assert.ok(a.rows.has('id'));
});

test('cloud endpoints isolate accounts, reject CSRF, enforce revisions and consume one-time desktop codes', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync('cloud/sync-schema.sql','utf8'));
    const origin='https://market-lens.test';
    const tokens = ['a'.repeat(32),'b'.repeat(32)];
    for (const [index,token] of tokens.entries()) {
      const digest = Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))).toString('hex');
      db.prepare('INSERT INTO sync_sessions VALUES (?,?,?,?)').run(digest,String(index),'demo@example.com',Date.now());
    }
    const env:Parameters<typeof serveSync>[1] = {
      PUBLIC_ORIGIN:origin, GOOGLE_CLIENT_ID:'example', GOOGLE_CLIENT_SECRET:'fixture',
      DB:{prepare(sql) { return {bind(...args) {
        return {...this,first:async<T>()=>(db.prepare(sql).get(...args) ?? null) as T | null,
          run:async()=>({meta:{changes:Number(db.prepare(sql).run(...args).changes)}})};
      },first:async()=>null,run:async()=>{throw Error('Use bind');}}; }}
    };
    const call = (path:string,method='GET',token?:string,data?:unknown,requestOrigin=origin,expectedAccount=String(tokens.indexOf(token ?? ''))) =>
      serveSync(new Request(origin+'/api/sync/'+path,{method,headers:{Origin:requestOrigin,'X-Market-Lens-Account':expectedAccount,
        ...(token ? {Cookie:'__Host-market-lens='+token} : {})},body:data===undefined ? undefined : JSON.stringify(data)}),env);
    assert.equal((await call('workspace')).status,401);
    const mutation = {revision:0,records:{'pref/interval-grid':'["15m"]'}};
    assert.equal((await call('workspace','PUT',tokens[0],mutation,'https://other.test')).status,403);
    assert.equal((await (await call('workspace','PUT',tokens[0],mutation)).json()).revision,1);
    assert.equal(await (await call('workspace','PUT',tokens[0],mutation)).json(),null);
    assert.deepEqual(await (await call('workspace','GET',tokens[1])).json(),{revision:0,records:{}});
    assert.equal((await call('workspace','PUT',tokens[1],mutation,origin,'0')).status,409);
    const code = await (await call('device-code','POST',tokens[0],{})).json();
    assert.equal((await call('claim','POST',undefined,{code})).status,200);
    assert.equal((await call('claim','POST',undefined,{code})).status,401);
  } finally { db.close(); }
});
