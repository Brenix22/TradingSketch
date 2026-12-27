import test from 'node:test';
import assert from 'node:assert/strict';
import { tradeFeed } from '../src/alert-feed.ts';
import { requestDelivery, deliver } from '../src/web-notification.ts';

test('OKX price monitor uses the standard secure port allowed by browser CSP',()=>{
  assert.equal(tradeFeed('okx-spot','BTCUSDT')?.url,'wss://ws.okx.com/ws/v5/public');
});

test('notification permission is requested once and click opens the triggering instrument',async()=>{
  let requests=0,focused=false;
  const entries:Notice[]=[];
  class Notice {
    static permission:NotificationPermission='default';
    static async requestPermission(){ requests++; return this.permission='granted' as const; }
    onclick?:()=>void;
    title:string; options:NotificationOptions;
    constructor(title:string, options:NotificationOptions){ this.title=title; this.options=options; entries.push(this); }
    close(){}
  }
  const api=Notice as unknown as typeof Notification;
  const trigger={instrument:'binance:BTCUSDT',price:100,actual:101,name:'Break',message:'test',id:'1',time:1,direction:'up'} as const;
  deliver(trigger,()=>{},api);
  assert.equal(entries.length,0);
  await requestDelivery(api);
  await requestDelivery(api);
  assert.equal(requests,1);
  deliver(trigger,()=>{focused=true;},api);
  assert.equal(entries.length,1);
  assert.match(entries[0].title,/BTCUSDT/);
  assert.equal(entries[0].options.silent,true);
  entries[0].onclick?.();
  assert.ok(focused);
  Notice.permission='denied';
  await requestDelivery(api);
  assert.equal(requests,1);
  deliver(trigger,()=>{},api);
  assert.equal(entries.length,1);
});
