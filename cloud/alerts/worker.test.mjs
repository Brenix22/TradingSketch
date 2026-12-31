import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {prepare,evaluateMinutes} from './engine.mjs';
import worker,{scan,validSubscription} from './worker.mjs';
const now=1800000000000;
const input={instrument:'binance:BTCUSDT',price:100,interval:'5m',condition:'up',id:'rule',armed:now,
  frequency:'once',expires:null};
const row={start:now,open:90,high:101,low:86,close:94};
test('a touched level triggers once even after recovery and repeated uploads',()=>{
  const [a]=prepare([input],[],now);
  assert.equal(evaluateMinutes(a,[row]).length,1);
  const saved=prepare([input],[a],now+60000);
  assert.equal(saved[0].status,'triggered');
  assert.deepEqual(evaluateMinutes(saved[0],[row]),[]);
  assert.deepEqual(prepare([],saved,now),[]);
  assert.equal(prepare([{...input,armed:now+1}],saved,now+1)[0].status,'active');
});
test('no retroactive wick, close-only or expired false positives',()=>{
  for(const [x,t] of [[input,now+1],[{...input,frequency:'close'},now],[{...input,expires:now+1000},now]]){
    const [a]=prepare([x],[],t);
    assert.deepEqual(evaluateMinutes(a,[row]),[]);
  }
  assert.throws(()=>prepare([{...input,instrument:'demo:BTCUSDT'}],[],now));
});
test('reject unauthorized subscriptions and non-push endpoints',async()=>{
  const r=await worker.fetch(new Request('https://example.org',{method:'POST',headers:{origin:'https://tradingsketch.web.app','content-type':'application/json'}}),{VAPID:'{}'});
  assert.equal(r.status,401);
  assert.equal(validSubscription({endpoint:'https://example.com/'}),false);
});
test('scheduled delivery, deduplication, retry and stale subscriptions with in-memory D1',async()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
  const DB={prepare(sql){
    const q=db.prepare(sql);
    return {all:()=>({results:q.all()}),bind:(...args)=>({run:()=>({meta:q.run(...args)})})};
  }};
  for(const d of ['a','b','c'])db.prepare('INSERT INTO devices VALUES(?,?,?,?,?,?,1)').run(d,d,JSON.stringify({d}),JSON.stringify(prepare([input],[],now)),'[]',now);
  let fetched=0;
  const sent=[];
  await scan({DB},now+60000,async()=>{fetched++;return [row]},async(_,sub,msg)=>{
    assert.equal(msg.events[0].price,100);sent.push(sub.d);return {a:201,b:410,c:503}[sub.d];
  });
  assert.equal(fetched,1);assert.equal(sent.length,3);
  assert.equal(db.prepare('SELECT count(*) n FROM devices').get().n,2);
  const retry=[];
  await scan({DB},now+120000,async()=>[row],async(_,s)=>{retry.push(s.d);return 201;});
  assert.deepEqual(retry,['c']);
  db.close();
});
