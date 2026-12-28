import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

// Exercise the real session controller with synthetic Firebase events only.
const script=ts.transpileModule(readFileSync(new URL('../src/user-sessions.mts',import.meta.url),'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText;

function harness(){
  const events:string[]=[];
  const navigator={userAgent:'test',onLine:true};
  const key='device_'+'a'.repeat(36);
  let online:()=>Promise<void>,fail:()=>void,snapshot:(s:unknown)=>void;
  const store={
    getFirestore:()=>({}),doc:()=>({}),serverTimestamp:()=>({seconds:100}),
    onSnapshot(_ref:unknown,_opts:unknown,notify:typeof snapshot,error:typeof fail){
      events.push('watch');snapshot=notify;fail=error;
      return ()=>events.push('unsubscribe');
    },
    setDoc:async()=>{events.push('register')},
    deleteDoc:async()=>{events.push('delete')}
  };
  const exports:any={};
  runInNewContext(script,{
    exports,navigator,require:()=>store,localStorage:{getItem:()=>key.slice(7)},
    window:{addEventListener:(_name:string,fn:typeof online)=>{online=fn}},
    setInterval:()=>{},setTimeout:()=>{}
  });
  const user={uid:'test',getIdToken:async()=>'',getIdTokenResult:async()=>({claims:{auth_time:50}})};
  return {
    events,navigator,user,key,
    start:()=>exports.sessions.start(user,async()=>{events.push('expired')}),
    clear:()=>exports.sessions.clear(),
    reconnect:()=>{navigator.onLine=true;return online()},
    fail:()=>fail(),
    send:(data:unknown,fromCache=false)=>snapshot({metadata:{fromCache},data:()=>data})
  };
}

test('offline start subscribes once on reconnect and respects remote logout',async()=>{
  const h=harness();h.navigator.onLine=false;await h.start();
  await Promise.all([h.reconnect(),h.reconnect()]);
  h.send({until:{seconds:60}},true);
  assert.deepEqual(h.events,['watch']);
  h.send({[h.key]:{closed:true,login:50}});
  await h.reconnect();
  assert.deepEqual(h.events,['watch','unsubscribe','expired']);
});

test('token and listener errors recover, invalidation expires exactly once',async()=>{
  const h=harness();
  const good=h.user.getIdTokenResult;
  h.user.getIdTokenResult=async()=>{throw {code:'auth/network-request-failed'}};
  await h.start();
  h.user.getIdTokenResult=good;
  await h.reconnect();h.fail();await h.reconnect();
  assert.deepEqual(h.events,['watch','watch']);
  h.user.getIdToken=async()=>{throw {code:'auth/user-token-expired'}};
  await Promise.all([h.reconnect(),h.reconnect()]);
  assert.deepEqual(h.events,['watch','watch','unsubscribe','expired']);
});

test('account cleanup removes an unconfirmed registration and ignores delayed events',async()=>{
  const h=harness();await h.start();h.send({});
  await h.clear();h.send({});await h.reconnect();
  assert.deepEqual(h.events,['watch','register','unsubscribe','delete']);
});
