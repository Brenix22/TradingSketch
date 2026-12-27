import { validateSyncSnapshot, type SyncProfile } from '../src/sync-model.ts';

type Statement = {
  bind(...args: (string | number)[]): Statement;
  first<T>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
};
type Env = {
  DB: { prepare(sql: string): Statement };
  PUBLIC_ORIGIN: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
};
const prefix = '/api/sync/';
const workspaceLimit = 1024 * 1024;
const sessionCookie = '__Host-market-lens';
const stateCookie = '__Host-market-lens-login';
const week = 7 * 86400;
const seconds = () => Math.floor(Date.now()/1000);
const authCode = () => crypto.randomUUID().replaceAll('-','');
const json = (body:unknown,status = 200) =>
  Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const cookie = (name:string,value:string,maxAge:number) =>
  `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const getCookie = (request:Request,name:string) => request.headers.get('Cookie')?.split(';')
  .map(part=>part.trim()).find(part=>part.startsWith(name+'='))?.slice(name.length+1);
const tokenFormat = /^[0-9a-f]{32}$/;
const hash = async (value:string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))]
  .map(byte=>byte.toString(16).padStart(2,'0')).join('');
const challenge = async (value:string) => btoa(String.fromCharCode(...new Uint8Array(
  await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))))
  .replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const redirect = (url:string | URL, cookies: string[] = []) => {
  const headers = new Headers({Location:String(url),'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  for (const value of cookies) headers.append('Set-Cookie',value);
  return new Response(null,{status:303,headers});
};
function page(title:string, contents:string) {
  return new Response(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><main><h1>${title}</h1>${contents}</main></html>`,{
    headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}
  });
}
async function body(request:Request, limit:number):Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw Error('Empty request');
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let bytes = 0, text = '';
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > limit) throw Error('Request too large');
      text += decoder.decode(value,{stream:true});
    }
  } finally { await reader.cancel().catch(()=>{}); }
}
async function newSession(env:Env, account:SyncProfile) {
  const token = authCode();
  await env.DB.prepare('INSERT INTO sync_sessions VALUES (?, ?, ?, ?)')
    .bind(await hash(token),account.id,account.email,seconds()+week).run();
  return token;
}

async function startLogin(env:Env, desktop:boolean) {
  const state = authCode(), verifier = authCode()+authCode();
  await env.DB.prepare('DELETE FROM sync_login WHERE expires <= ?').bind(seconds()).run();
  await env.DB.prepare('INSERT INTO sync_login VALUES (?, ?, ?, ?)').bind(state,verifier,Number(desktop),seconds()+600).run();
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id:env.GOOGLE_CLIENT_ID, redirect_uri:env.PUBLIC_ORIGIN+prefix+'callback', response_type:'code',
    scope:'openid email', state, code_challenge_method:'S256', code_challenge:await challenge(verifier),
    prompt:'select_account'
  }).toString();
  return redirect(url,[cookie(stateCookie,state,600)]);
}

async function finishLogin(request:Request,url:URL,env:Env) {
  const state = url.searchParams.get('state'), code = url.searchParams.get('code');
  if (!state || !tokenFormat.test(state) || state !== getCookie(request,stateCookie) || !code) return json('Вход не подтверждён.',400);
  const login = await env.DB.prepare('DELETE FROM sync_login WHERE state=? AND expires>? RETURNING verifier, desktop')
    .bind(state,seconds()).first<{verifier:string;desktop:number}>();
  if (!login) return json('Ссылка для входа устарела.',400);
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token',{
    method:'POST', body:new URLSearchParams({
      client_id:env.GOOGLE_CLIENT_ID, client_secret:env.GOOGLE_CLIENT_SECRET, code, code_verifier:login.verifier,
      redirect_uri:env.PUBLIC_ORIGIN+prefix+'callback', grant_type:'authorization_code'
    }), signal:AbortSignal.timeout(10000)
  });
  if (!tokenResponse.ok) return json('Не удалось завершить вход через Google.',502);
  const {access_token} = await tokenResponse.json() as {access_token?:string};
  if (!access_token) return json('Google не вернул токен.',502);
  const identity = await fetch('https://openidconnect.googleapis.com/v1/userinfo',{
    headers:{Authorization:'Bearer '+access_token}, signal:AbortSignal.timeout(10000)
  });
  if (!identity.ok) return json('Не удалось получить профиль Google.',502);
  const user = await identity.json() as {sub?:unknown;email?:unknown;email_verified?:unknown};
  if (typeof user.sub !== 'string' || !user.sub || typeof user.email !== 'string' || user.email_verified !== true) {
    return json('Адрес Google не подтверждён.',403);
  }
  const session = await newSession(env,{id:user.sub,email:user.email});
  return redirect(new URL(login.desktop ? prefix+'connect' : '/',url),[cookie(sessionCookie,session,week),cookie(stateCookie,'',0)]);
}

export async function serveSync(request:Request,env:Env):Promise<Response> {
  const url = new URL(request.url);
  if (url.origin !== env.PUBLIC_ORIGIN || !url.pathname.startsWith(prefix)) return json(null,404);
  const route = url.pathname.slice(prefix.length), method = request.method;
  if (route === 'login' && method === 'GET') return startLogin(env,url.searchParams.get('desktop') === '1');
  if (route === 'callback' && method === 'GET') return finishLogin(request,url,env);
  if (route === 'claim' && method === 'POST') {
    let input;
    try { input = await body(request,1024) as {code?:unknown}; } catch { return json(null,400); }
    if (typeof input?.code !== 'string' || !tokenFormat.test(input.code)) return json(null,400);
    const account = await env.DB.prepare('DELETE FROM sync_codes WHERE code_hash=? AND expires>? RETURNING account AS id, email')
      .bind(await hash(input.code),seconds()).first<SyncProfile>();
    return account ? json({token:await newSession(env,account)}) : json(null,401);
  }
  const auth = request.headers.get('Authorization');
  const token = auth?.startsWith('Bearer ') ? auth.slice(7) : getCookie(request,sessionCookie);
  const tokenHash = token && tokenFormat.test(token) ? await hash(token) : undefined;
  const account = tokenHash ? await env.DB.prepare('SELECT account AS id, email FROM sync_sessions WHERE token_hash=? AND expires>?')
    .bind(tokenHash,seconds()).first<SyncProfile>() : null;
  if (route === 'profile' && method === 'GET') return json(account);
  if (!account || !tokenHash) return json(null,401);
  if (route === 'workspace' && request.headers.get('X-Market-Lens-Account') !== account.id) return json(null,409);
  if (method !== 'GET' && request.headers.get('Origin') !== env.PUBLIC_ORIGIN && !auth) return json(null,403);
  if (route === 'connect' && method === 'GET') {
    return page('Подключение TradingSketch на ПК',`<form method="post" action="${prefix}device-code"><button>Создать одноразовый код</button></form>`);
  }
  if (route === 'device-code' && method === 'POST' && !auth) {
    const code = authCode();
    await env.DB.prepare('DELETE FROM sync_codes WHERE expires <= ?').bind(seconds()).run();
    await env.DB.prepare('INSERT INTO sync_codes VALUES (?, ?, ?, ?)').bind(await hash(code),account.id,account.email,seconds()+300).run();
    if (request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) {
      return page('Код для ПК',`<p>Вставьте код в окне «Аккаунт» в TradingSketch. Код действует пять минут.</p><code>${code}</code>`);
    }
    return json(code);
  }
  if (route === 'logout' && method === 'POST') {
    await env.DB.prepare('DELETE FROM sync_sessions WHERE token_hash=?').bind(tokenHash).run();
    const response = json(null);
    response.headers.append('Set-Cookie',cookie(sessionCookie,'',0));
    return response;
  }
  if (route === 'workspace' && method === 'GET') {
    const saved = await env.DB.prepare('SELECT revision, records FROM sync_workspaces WHERE account=?')
      .bind(account.id).first<{revision:number;records:string}>();
    return json(saved ? {revision:saved.revision,records:JSON.parse(saved.records)} : {revision:0,records:{}});
  }
  if (route === 'workspace' && method === 'PUT') {
    let snapshot;
    try { snapshot = validateSyncSnapshot(await body(request,workspaceLimit)); } catch { return json(null,400); }
    const payload = JSON.stringify(snapshot.records);
    const saved = snapshot.revision === 0
      ? await env.DB.prepare('INSERT OR IGNORE INTO sync_workspaces VALUES (?,1,?)').bind(account.id,payload).run()
      : await env.DB.prepare('UPDATE sync_workspaces SET revision=revision+1, records=? WHERE account=? AND revision=?')
        .bind(payload,account.id,snapshot.revision).run();
    return json(saved.meta.changes ? {revision:snapshot.revision+1,records:snapshot.records} : null);
  }
  return json(null,404);
}

export default {
  async fetch(request:Request,env:Env) {
    try { return await serveSync(request,env); }
    catch { return json('Сервис синхронизации временно недоступен.',503); }
  }
};
