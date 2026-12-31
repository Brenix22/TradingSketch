import {alertNotice,presentationCache,presentationKey} from '../src/alert-notice.ts';
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
  event.waitUntil((async()=>{
    const {events}=event.data.json();
    const first=events[0];
    let display;
    try{display=await (await caches.match(presentationKey,{cacheName:presentationCache}))?.json();}catch{}
    const language=display?.language||(self.navigator.language.startsWith('ru')?'ru':'en');
    const notices=events.map(e=>alertNotice(e,display?.labels?.[e.id],language));
    const body=notices.map(n=>n.body).join('\n');
    await self.registration.showNotification(notices[0].title,{
      body,icon:'/icon.png',tag:first.id+'-'+first.time,timestamp:first.time
    });
    for(const c of await self.clients.matchAll({type:'window'}))c.postMessage('ts-alert-refresh');
  })());
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const page=(await self.clients.matchAll({type:'window'})).find(c=>new URL(c.url).pathname==='/');
    if(page){await page.focus();page.postMessage('ts-alert-open');}
    else await self.clients.openWindow('/?alerts=1');
  })());
});
