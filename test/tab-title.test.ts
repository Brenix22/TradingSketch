import test from 'node:test';
import assert from 'node:assert/strict';
import {tabTitle} from '../src/tab-title.ts';
const format=new Intl.NumberFormat('ru-RU',{minimumFractionDigits:1,maximumFractionDigits:1});
test('tab follows futures ticks and daily direction',()=>{
 assert.equal(tabTitle('BTCUSDT',true,format,48340.1,49000),'BTCUSDT.P 48 340,1 ▼ −1.35%');
 assert.equal(tabTitle('BTCUSDT',true,format,49490,49000),'BTCUSDT.P 49 490,0 ▲ +1.00%');
});
test('spot and loading do not reuse previous futures data',()=>{
 assert.equal(tabTitle('ETHUSDT',false,format),'ETHUSDT');
 assert.equal(tabTitle('ETHUSDT',false,format,1500),'ETHUSDT 1 500,0');
 assert.equal(tabTitle('ETHUSDT',false,format,1500,1500),'ETHUSDT 1 500,0 0.00%');
});
