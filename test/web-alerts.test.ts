import test from 'node:test';
import assert from 'node:assert/strict';
import {browserAlerts} from '../src/web-alerts.mts';

test('browser alerts restore after restart and edits in a second tab preserve the first tab',async()=>{
  const memory=new Map<string,string>();
  const localStorage={getItem:(key:string)=>memory.get(key)??null,setItem:(key:string,value:string)=>memory.set(key,value)};
  const original=Object.getOwnPropertyDescriptor(navigator,'locks');
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:(_key:string,fn:()=>unknown)=>fn()}});
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:localStorage});
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:localStorage});
  try{
    const a=browserAlerts(), b=browserAlerts();
    const input={instrument:'demo:BTCUSDT',price:100,name:'A',interval:'5m',condition:'both',frequency:'every',
      desktop:false,sound:'bell',volume:65,message:'test',expires:null} as const;
    const id=(await a.run({op:'save',input})).alerts[0].id;
    await b.run({op:'save',input:{...input,name:'B'}});
    await a.run({op:'pause',id});
    const result=await browserAlerts().run({op:'list'});
    assert.deepEqual(result.alerts.map(x=>[x.name,x.status]),[['B','active'],['A','paused']]);
  }finally{
    if(original)Object.defineProperty(navigator,'locks',original);
    else Reflect.deleteProperty(navigator,'locks');
    Reflect.deleteProperty(globalThis,'localStorage');
    Reflect.deleteProperty(globalThis,'sessionStorage');
  }
});
