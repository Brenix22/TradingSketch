import { net, safeStorage, shell } from 'electron';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { validateSyncSnapshot, type SyncProfile, type SyncSnapshot, type SyncTransport } from './sync-model.ts';

export function desktopSync(profilePath: string, configuredOrigin: string | undefined): SyncTransport | undefined {
  if (!configuredOrigin) return;
  let origin: URL;
  try { origin = new URL(configuredOrigin); } catch { return; }
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' ||
      origin.search || origin.hash) return;
  const base = new URL('/api/sync/',origin);
  const credentialPath = join(profilePath,'account-session.dat');
  let pending: Promise<unknown> = Promise.resolve();

  function serialize<T>(task:()=>Promise<T>):Promise<T> {
    const result = pending.then(task);
    pending = result.catch(()=>{});
    return result;
  }
  async function loadToken() {
    if (!safeStorage.isEncryptionAvailable()) return;
    try {
      const {server,token} = JSON.parse(safeStorage.decryptString(await readFile(credentialPath)));
      if (server === origin.origin && typeof token === 'string' && /^[0-9a-f]{32}$/.test(token)) return token;
    } catch { /* Missing or unusable credentials require reauthentication. */ }
  }
  async function call<T>(path:string,method = 'GET',body?:unknown,token?:string,account?:string):Promise<T> {
    const encoded = body === undefined ? undefined : JSON.stringify(body);
    if (encoded !== undefined && Buffer.byteLength(encoded)>1024*1024) throw Error('Слишком много данных для синхронизации.');
    const response = await net.fetch(new URL(path,base).href,{
      method, body:encoded, signal:AbortSignal.timeout(10000), redirect:'error', credentials:'omit',
      headers:{...(encoded === undefined ? {} : {'Content-Type':'application/json'}),
        ...(account ? {'X-Market-Lens-Account':account} : {}),
        ...(token ? {Authorization:'Bearer '+token} : {})}
    });
    if (!response.ok) throw Error(`Сервис синхронизации вернул HTTP ${response.status}.`);
    return await response.json() as T;
  }
  return {
    profile:()=>serialize(async()=>{
      const token = await loadToken();
      return token ? call<SyncProfile | null>('profile','GET',undefined,token) : null;
    }),
    download:account=>serialize(async()=>validateSyncSnapshot(await call('workspace','GET',undefined,await loadToken(),account))),
    upload:(account,snapshot)=>serialize(async()=>call<SyncSnapshot | null>('workspace','PUT',validateSyncSnapshot(snapshot),await loadToken(),account)),
    openLogin:()=>shell.openExternal(new URL('login?desktop=1',base).href),
    claim:code=>serialize(async()=>{
      if (typeof code !== 'string' || !/^[0-9a-f]{32}$/.test(code)) throw Error('Проверьте одноразовый код.');
      if (!safeStorage.isEncryptionAvailable()) throw Error('Хранилище учётных данных Windows недоступно.');
      const {token} = await call<{token:string}>('claim','POST',{code});
      if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) throw Error('Некорректный ответ сервера.');
      const temporaryPath = credentialPath+'.tmp';
      await writeFile(temporaryPath,safeStorage.encryptString(JSON.stringify({server:origin.origin,token})),{mode:0o600});
      await rename(temporaryPath,credentialPath);
    }),
    logout:()=>serialize(async()=>{
      const token = await loadToken();
      if (token) await call('logout','POST',{},token);
      await rm(credentialPath,{force:true});
    })
  };
}
