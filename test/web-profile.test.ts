import {test} from 'node:test';
import assert from 'node:assert/strict';
import {guestStorage,profileStorage,loginInstrument} from '../src/web-profile.ts';

function storage(){
  const data=new Map<string,string>();
  return {getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>data.set(key,value),removeItem:(key:string)=>data.delete(key)};
}
test('new profile starts empty at BTC 4h without copying guest content',()=>{
  const local=storage();
  local.setItem('drawing-favorites','["zone"]');
  const account=profileStorage(local,'first');
  assert.equal(loginInstrument(account),'binance:BTCUSDT');
  assert.equal(account.getItem('interval'),'4h');
  assert.equal(account.getItem('drawing-favorites'),'[]');
  assert.equal(account.getItem('chart-indicators'),'[]');
  assert.equal(local.getItem('drawing-favorites'),'["zone"]');
});
test('returning profile uses first listed market, skips hidden symbols and keeps the exchange',()=>{
  const local=storage(),account=profileStorage(local,'first');
  account.setItem('watchlist-membership',JSON.stringify({sections:[{id:'one',name:'Watch',symbols:['binance:BTCUSDT','bybit-spot:ETHUSDT','binance:SOLUSDT']}],visible:['binance:SOLUSDT','bybit-spot:ETHUSDT']}));
  assert.equal(loginInstrument(profileStorage(local,'first')),'bybit-spot:ETHUSDT');
  assert.equal(loginInstrument(profileStorage(local,'other')),'binance:BTCUSDT');
});

test('guest and new accounts start clean and retain independent settings',()=>{
  const local=storage();
  for(const p of [guestStorage(local),profileStorage(local,'one'),profileStorage(local,'two')]){
    assert.equal(p.getItem('interval'),'4h');
    assert.equal(p.getItem('symbol'),'BTCUSDT');
    for(const k of ['interval-favorites','study-favorites','drawing-favorites','chart-indicators'])assert.equal(p.getItem(k),'[]');
    assert.deepEqual(JSON.parse(p.getItem('watchlist-membership')!),{sections:[],visible:[]});
    assert.equal(p.getItem('chart-appearance'),null);
    p.setItem('chart-appearance','custom');
    p.setItem('interval','15m');
  }
  assert.equal(guestStorage(local).getItem('interval'),'15m');
  assert.equal(profileStorage(local,'one').getItem('chart-appearance'),'custom');
  assert.equal(guestStorage(local,true).getItem('chart-appearance'),null);
  assert.equal(local.getItem('chart-appearance'),'custom');
});
