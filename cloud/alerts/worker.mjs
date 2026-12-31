import {createRemoteJWKSet,jwtVerify} from 'jose';
import {buildPushHTTPRequest} from '@pushforge/builder';
import {candles,evaluateMinutes,prepare} from './engine.mjs';

const origin='https://tradingsketch.web.app',project='REPLACE_WITH_FIREBASE_PROJECT_ID';
const jwks=createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));
const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization,content-type',
  'Access-Control-Allow-Methods':'POST,GET,OPTIONS','Cache-Control':'no-store'};
const reply=(body,status=200)=>Response.json(body,{status,headers});
const pushHosts=new Set(['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com']);
export function validSubscription(s){
  const u=new URL(s.endpoint);
  return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&!u.hash&&
    (pushHosts.has(u.hostname)||u.hostname.endsWith('.push.apple.com')||u.hostname.endsWith('.notify.windows.com'))&&
    /^[\w-]{87}$/.test(s.keys.p256dh)&&/^[\w-]{22}$/.test(s.keys.auth);
}
async function send(env,sub,payload){
  if(!validSubscription(sub))throw Error();
  const {endpoint,headers,body}=await buildPushHTTPRequest({privateJWK:JSON.parse(env.VAPID),
    subscription:sub,message:{payload,adminContact:origin,options:{ttl:300,urgency:'high'}}});
  const res=await fetch(endpoint,{method:'POST',headers,body,redirect:'manual',signal:AbortSignal.timeout(8000)});
  return res.status;
}
async function handle(request,env){
  if(request.headers.get('origin')!==origin)return reply({},403);
  if(request.method==='OPTIONS')return reply({});
  if(!env.VAPID)return reply({},503);
  if(request.method==='GET'){
    const {x,y}=JSON.parse(env.VAPID);
    return reply({key:btoa('\x04'+[x,y].map(k=>atob(k.replaceAll('-','+').replaceAll('_','/'))).join('')).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')});
  }
  if(request.method!=='POST'||!request.headers.get('content-type')?.startsWith('application/json'))return reply({},400);
  let owner;
  try{
    const token=request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
    const {payload}=await jwtVerify(token,jwks,{issuer:'https://securetoken.google.com/'+project,audience:project,
      algorithms:['RS256'],requiredClaims:['sub','exp','iat']});
    owner=payload.sub;
    if(!owner||owner.length>128||payload.firebase?.sign_in_provider==='anonymous')throw Error();
  }catch{return reply({},401);}
  if(Number(request.headers.get('content-length')??Infinity)>400000)return reply({},413);
  const {device,op,subscription,rules}=await request.json();
  if(!/^[a-f0-9-]{36}$/.test(device))return reply({},400);
  const db=env.DB;
  if(op==='off'){
    await db.prepare('DELETE FROM devices WHERE owner=? AND device=?').bind(owner,device).run();
    return reply({});
  }
  const old=await db.prepare('SELECT * FROM devices WHERE owner=? AND device=?').bind(owner,device).first();
  const report=rules=>({registered:!!rules,events:old?JSON.parse(old.events):[],
    health:(rules??[]).filter(r=>r.status==='active').map(r=>({id:r.id,market:r.instrument,checked:r.checked,state:r.health}))});
  if(op==='read')return reply(report(old?JSON.parse(old.rules):null));
  if(op!=='save'||!validSubscription(subscription))return reply({},400);
  const history=old?JSON.parse(old.events):[];
  const now=Date.now(),next=prepare(rules,old?JSON.parse(old.rules):[],now)
    .filter(r=>!history.some(e=>e.completed&&e.id===r.id&&e.armed===r.armed));
  if(!old){
    const {n}=await db.prepare('SELECT count(*) n FROM devices WHERE owner=?').bind(owner).first();
    if(n>=5)return reply({},429);
  }
  const result=await db.prepare(`INSERT INTO devices(owner,device,subscription,rules,events,touched)
    VALUES(?,?,?,?,'[]',?) ON CONFLICT(owner,device) DO UPDATE SET subscription=excluded.subscription,
    rules=excluded.rules,touched=excluded.touched,version=version+1 WHERE version=?`)
    .bind(owner,device,JSON.stringify({endpoint:subscription.endpoint,keys:subscription.keys}),JSON.stringify(next),now,old?.version??0).run();
  if(!result.meta.changes)return reply({},409);
  return reply(report(next));
}
export async function scan(env,now,load=candles,deliver=send){
  const db=env.DB;
  await db.prepare('DELETE FROM devices WHERE touched<?').bind(now-90*86400000).run();
  const {results}=await db.prepare("SELECT * FROM devices WHERE rules!='[]' ORDER BY json_extract(rules,'$[0].scanTime') ASC LIMIT 8").all();
  const feeds=new Map();
  for(const d of results){
    const rules=JSON.parse(d.rules),found=[];
    // Check least recently sampled markets first when the free-tier budget is full.
    for(const rule of [...rules].sort((a,b)=>(a.sampled??0)-(b.sampled??0))){
      if(rule.status!=='active')continue;
      if(rule.expires!==null&&rule.expires<=now){rule.status='expired';continue;}
      if(!feeds.has(rule.instrument)&&feeds.size<16)feeds.set(rule.instrument,load(rule.instrument,now).catch(()=>[]));
      if(!feeds.has(rule.instrument))continue;
      rule.sampled=now;
      const rows=await feeds.get(rule.instrument);
      rule.checked=now;
      rule.health=!rows?.length?'missing':rows[0].sample?(rule.frequency==='close'?'missing':'sample'):'ok';
      if(rows)found.push(...evaluateMinutes(rule,rows));
    }
    const history=[...found.reverse(),...JSON.parse(d.events)].slice(0,30);
    const args=[d.owner,d.device,d.version];
    const update=await db.prepare('UPDATE devices SET rules=?,events=?,version=version+1 WHERE owner=? AND device=? AND version=?')
      .bind(JSON.stringify(rules.filter(r=>r.status==='active'||(r.status==='triggered'&&now-r.last<3600000))
        .map((r,i)=>i===0?{...r,scanTime:now}:r)),JSON.stringify(history),...args).run();
    if(!update.meta.changes||!found.length)continue;
    try{
      const code=await deliver(env,JSON.parse(d.subscription),{events:found.slice(0,4)});
      if(code===404||code===410)await db.prepare('DELETE FROM devices WHERE owner=? AND device=? AND version=?').bind(d.owner,d.device,d.version+1).run();
      else if(code>=300)throw Error();
    }catch{
      await db.prepare('UPDATE devices SET rules=?,events=?,version=version+1 WHERE owner=? AND device=? AND version=?')
        .bind(d.rules,d.events,d.owner,d.device,d.version+1).run();
    }
  }
}
export default {
  async fetch(request,env){try{return await handle(request,env);}catch{return reply({},400);}},
  async scheduled(controller,env){
    await scan(env,Date.now());
  }
};
