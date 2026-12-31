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

test('indicators survive independent zoom, reload and removal across devices',async()=>{
 const a=device(),b=device(),server=cloud();
 const sync=(d:typeof a)=>syncWorkspace(d.api,server.transport,d.storage,{auto:true,apply:true,connect:true});
 const tabs='workspace-chart-tabs',key='chart-indicators';
 const rsi={id:'r',kind:'RSI',length:14},custom={id:'c',kind:'CUSTOM',study:{source:'plot(close)'}};
 const save=(d:typeof a,zoom:number,indicators:object[])=>{
   d.storage.setItem(key,JSON.stringify(indicators));
   d.storage.setItem(tabs,JSON.stringify({active:'a',tabs:[{id:'a',view:{zoom,indicators}},{id:'other',view:{indicators:[rsi]}}]}));
 };
 const view=(d:typeof a)=>JSON.parse(d.storage.getItem(tabs)!).tabs[0].view;
 save(a,10,[]);await sync(a);await sync(b);
 save(b,20,[]);save(a,10,[rsi,custom]);await sync(a);await sync(b);
 assert.deepEqual(view(b),{zoom:20,indicators:[rsi,custom]});
 assert.equal(JSON.stringify(view(b).indicators),b.storage.getItem(key));
 save(b,20,[{...rsi,length:7,hidden:true}]);await sync(b);await sync(a);
 assert.deepEqual(view(a).indicators,[{...rsi,length:7,hidden:true}]);
 save(a,10,[]);await sync(a);await sync(b);
 assert.deepEqual(view(b).indicators,[]);
 assert.deepEqual(JSON.parse(b.storage.getItem(tabs)!).tabs[1].view.indicators,[rsi]);
});

test('linked empty profile receives studies and simultaneous indicator edits stay unresolved',async()=>{
 const a=device(),b=device(),server=cloud();
 const sync=(d:typeof a)=>syncWorkspace(d.api,server.transport,d.storage,{auto:true,apply:true,connect:true});
 const tabs='workspace-chart-tabs',key='chart-indicators';
 function save(d:typeof a,id:string,length:number) {
   const indicators=length?[{kind:'RSI',id:'r',length}]:[];
   const view={indicators,layout:{selected:1,panels:[{indicators:[]},{indicators}]}};
   d.storage.setItem(key,JSON.stringify(indicators));
   d.storage.setItem(tabs,JSON.stringify({active:id,tabs:[{id,view}]}));
 }
 save(a,'pc',14);await sync(a);
 save(b,'phone',0);await sync(b);
 const view=JSON.parse(b.storage.getItem(tabs)!).tabs[0].view;
 assert.equal(view.indicators[0].length,14);
 assert.deepEqual(view.layout.panels[1].indicators,view.indicators);
 assert.deepEqual(view.layout.panels[0].indicators,[]);
 save(a,'pc',10);save(b,'phone',20);await sync(a);
 assert.equal((await sync(b)).state,'conflict');
 assert.equal(JSON.parse(b.storage.getItem(key)!)[0].length,20);
 assert.equal(JSON.parse(server.version().records['pref/'+key])[0].length,10);
});

test('a local deletion made during upload survives a concurrent incoming change',async()=>{
  const a=device(), b=device(), server=cloud();
  const sync=(client:typeof a)=>syncWorkspace(client.api,server.transport,client.storage,{apply:true,auto:true,connect:true});
  a.rows.set('base',draw('base',1));
  await sync(a);await sync(b);
  b.rows.set('incoming',draw('incoming',2));await sync(b);
  a.rows.set('temporary',draw('temporary',3));
  const delayed:SyncTransport={...server.transport,async upload(account,change){
    const saved=await server.transport.upload(account,change);
    a.rows.delete('temporary');
    return saved;
  }};
  assert.equal((await syncWorkspace(a.api,delayed,a.storage,{apply:true,auto:true})).state,'retry');
  await sync(a);await sync(b);
  assert.ok(a.rows.has('incoming'));
  assert.equal(a.rows.has('temporary'),false);
  assert.equal(b.rows.has('temporary'),false);
});

test('deletion versus edit stays unresolved across restarts while independent records merge',async()=>{
  const a=device(), b=device(), server=cloud();
  const sync=(client:typeof a)=>syncWorkspace(client.api,server.transport,client.storage,{apply:true,auto:true,connect:true});
  a.rows.set('zone',draw('zone',100));
  await sync(a);await sync(b);
  a.rows.delete('zone');await sync(a);
  b.rows.set('zone',draw('zone',110));
  b.storage.setItem('drawing-templates-v1','["new"]');
  const result=await sync(b);
  assert.equal(result.state,'conflict');
  assert.equal((await sync(b)).state,'conflict');
  assert.equal(b.rows.get('zone')?.anchors[0].value,110);
  await sync(a);
  assert.equal(a.storage.getItem('drawing-templates-v1'),'["new"]');
  assert.equal(a.rows.has('zone'),false);
  await syncWorkspace(b.api,server.transport,b.storage,{apply:true,conflict:{revision:result.revision,side:'local'}});
  await sync(a);
  assert.equal(a.rows.get('zone')?.anchors[0].value,110);
});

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

import {accountStorage} from '../src/web-profile.ts';
import {inspectLocalData} from '../src/local-data.ts';

test('profile export and sync omit guest, credentials and other accounts',async()=>{
  const {storage,rows,api}=device();
  const alice=accountStorage(storage,'alice'),bob=accountStorage(storage,'bob');
  storage.setItem('drawing-favorites','guest-private');
  storage.setItem('firebase:authUser','token-private');
  bob.setItem('drawing-favorites','bob-private');
  alice.setItem('device-secret','alice-private');
  alice.setItem('drawing-favorites','["level"]');
  rows.set('level',draw('level',10));
  const result=await inspectLocalData(api,alice);
  assert.equal(result.drawings,1);
  assert.equal(result.preferences,1);
  assert.equal(result.pending,2);
  assert.doesNotMatch(JSON.stringify(result.backup),/private|alice|bob/);
  const c=cloud();
  assert.equal((await syncWorkspace(api,c.transport,bob,{apply:true,connect:true})).state,'different-account');
  assert.equal(c.version().revision,0);
  await syncWorkspace(api,c.transport,alice,{apply:true,connect:true});
  assert.equal((await inspectLocalData(api,alice)).pending,0);
  assert.doesNotMatch(JSON.stringify(c.version()),/private/);
  assert.equal(bob.getItem('sync-checkpoint'),null);
  c.online(false);rows.clear();
  accountStorage(storage,'alice').setItem('chart-type','line');
  await assert.rejects(syncWorkspace(api,c.transport,alice,{apply:true}));
  const restart=accountStorage(storage,'alice');
  const pending=await inspectLocalData(api,restart);
  assert.equal(pending.pending,2);
  assert.equal(pending.deletions,1);
  c.online(true);
  await syncWorkspace(api,c.transport,restart,{apply:true});
  assert.equal((await inspectLocalData(api,restart)).pending,0);
  assert.equal(c.version().records['pref/chart-type'],'line');
  assert.equal(Object.keys(c.version().records).length,2);
});

import {packWorkspace,unpackWorkspace} from '../src/workspace-codec.ts';
test('compressed workspace, split bytes and legacy JSON',async()=>{
 const raw=JSON.stringify({name:'Рисунок BTC'.repeat(25000)});
 const plain=new TextEncoder().encode(raw);
 const packed=await packWorkspace(raw);
 assert.ok(packed.length<plain.length/4);
 assert.equal(await unpackWorkspace([packed.slice(0,51),packed.slice(51)]),raw);
 assert.equal(await unpackWorkspace([plain]),raw);
 await assert.rejects(unpackWorkspace([packed.slice(0,-8)]));
});
test('failed initial pairing waits for explicit retry after restart',async()=>{
 const d=device(),c=cloud(),storage=accountStorage(d.storage,'alice');
 c.online(false);
 const broken={...c.transport,profile:async()=>({id:'alice',email:''}),download:async()=>{throw Error('offline')}};
 await assert.rejects(syncWorkspace(d.api,broken,storage,{connect:true,apply:true}));
 c.online(true);
 assert.equal((await syncWorkspace(d.api,c.transport,storage,{apply:false})).state,'unlinked');
});

test('auto sync both ways despite a conflict, defers incoming while editing',async()=>{
 const a=device(),b=device(),server=cloud();
 const sync=(d:ReturnType<typeof device>,idle=true)=>syncWorkspace(d.api,server.transport,d.storage,{auto:true,apply:true,connect:true,canApply:()=>idle});
 a.rows.set('shared',draw('shared',1));
 await sync(a);await sync(b);
 a.rows.set('shared',draw('shared',2));b.rows.set('shared',draw('shared',3));
 a.rows.set('from-pc',draw('from-pc',4));b.rows.set('from-mobile',draw('from-mobile',5));
 await sync(a);
 assert.equal((await sync(b,false)).state,'incoming');
 assert.equal(b.rows.has('from-pc'),false);
 await sync(b);await sync(a);
 assert.ok(b.rows.has('from-pc')&&a.rows.has('from-mobile'));
 assert.equal((await sync(b)).state,'conflict');
 assert.equal(b.rows.get('shared')?.anchors[0].value,3);
 assert.equal(a.rows.get('shared')?.anchors[0].value,2);
});
