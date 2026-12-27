import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';

const origin = 'https://tradingsketch.web.app';
let busy = false;

async function openBrowser(url:string) {
  if(process.platform==='win32'){
    for(const root of [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]){
      if(!root)continue;
      const chrome=join(root,'Google','Chrome','Application','chrome.exe');
      if(!existsSync(chrome))continue;
      await new Promise<void>((resolve,reject)=>{
        const child=spawn(chrome,[url],{shell:false,detached:true,stdio:'ignore'});
        child.once('error',reject);
        child.once('spawn',()=>{child.unref();resolve();});
      });
      return;
    }
  }
  const { shell } = await import('electron');
  await shell.openExternal(url);
}

// Only the Google credential reaches Firebase Auth in the renderer. The URL
// fragment carries a one-use challenge, never the credential or Firebase session.
export async function desktopGoogle(open = openBrowser, timeoutMs = 180_000, confirm?:(token:string)=>Promise<boolean>):Promise<string> {
  if (busy) throw Error('desktop-google-busy');
  busy = true;
  const server = createServer({requestTimeout:10_000, headersTimeout:5_000, keepAliveTimeout:1_000});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<string>((resolve,reject) => {
      const state = randomBytes(32).toString('hex');
      let host = '';
      let used = false;
      timer = setTimeout(() => reject(Error('desktop-google-timeout')), timeoutMs);
      server.on('error', () => reject(Error('desktop-google-listener')));
      server.on('request', (req,res) => {
        const headers = req.headers;
        const deny = () => { res.writeHead(403, {Connection:'close'}).end(); };
        if (used || !host || headers.host !== host || headers.origin !== origin || req.url !== '/callback') {
          return deny();
        }
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Cache-Control','no-store');
        if (req.method === 'OPTIONS' && headers['access-control-request-method'] === 'POST') {
          res.writeHead(204, {
            'Access-Control-Allow-Methods':'POST',
            'Access-Control-Allow-Headers':'Content-Type',
            'Access-Control-Allow-Private-Network':'true'
          }).end();
          return;
        }
        if (req.method !== 'POST' || headers['content-type']?.split(';')[0].trim() !== 'application/json'
          || Number(headers['content-length']) > 16384) return deny();
        const chunks:Buffer[] = [];
        let size = 0;
        req.on('error', () => res.destroy());
        req.on('data', (chunk:Buffer) => {
          size += chunk.length;
          if (size > 16384) req.destroy();
          else chunks.push(chunk);
        });
        req.on('end', () => {
          if (used || size > 16384) return deny();
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString());
            if (typeof data?.state !== 'string' || !/^[a-f0-9]{64}$/.test(data.state)
              || !timingSafeEqual(Buffer.from(data.state),Buffer.from(state))
              || typeof data.idToken !== 'string' || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(data.idToken)) return deny();
            used = true;
            clearTimeout(timer);
            timer=setTimeout(()=>reject(Error('desktop-google-timeout')),29000);
            const finish=(ok:boolean)=>{
              res.writeHead(ok?200:409, {'Content-Type':'application/json', Connection:'close'});
              res.end(JSON.stringify({ok}), () => resolve(data.idToken));
            };
            if(confirm)void confirm(data.idToken).then(finish,()=>finish(false));
            else finish(true);
          } catch { deny(); }
        });
      });
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') return reject(Error('desktop-google-listener'));
        host = '127.0.0.1:' + address.port;
        const link = origin + '/desktop-login.html#port=' + address.port + '&state=' + state;
        void open(link).catch(() => reject(Error('desktop-google-browser')));
      });
    });
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
    busy = false;
  }
}
