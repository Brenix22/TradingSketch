import {build} from 'esbuild';
import {readFile, writeFile, copyFile, mkdir, stat} from 'node:fs/promises';
import {webAsset} from './web-assets.mjs';
import {createServer} from 'node:http';
import {extname} from 'node:path';
import {execFile} from 'node:child_process';

const out = process.argv.includes('--cloudflare') ? 'web-dist/cloudflare' : 'web-dist';
await mkdir(out,{recursive:true});
const html = await readFile('ui/index.html','utf8');
const entry = '<script src="../dist/ui.js" defer></script>';
if (!html.includes(entry)) throw Error('Missing desktop entry');
const hosts = [
  'https://tradingsketch-alerts.tradingsketch.workers.dev',
  'https://api.binance.com','https://api.bytick.com',
  'https://fapi.binance.com','https://data-api.binance.vision','https://api.bybit.com','https://www.okx.com',
  'wss://fstream.binance.com','wss://data-stream.binance.vision','wss://stream.bybit.com',
  'wss://ws.okx.com','wss://ws-fapi.binance.com','wss://ws-api.binance.com'
];
let page = html.replace("default-src 'none';","default-src 'none'; manifest-src 'self';").replace('</head>','<link rel="manifest" href="/alerts.webmanifest"><link rel="apple-touch-icon" href="/icon.png"></head>').replace(entry,'<link rel="stylesheet" href="web.css"><link rel="icon" href="icon.png"><script type="module" src="web.js"></script>')
  .replace("script-src 'self'; connect-src https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com;", "script-src 'self' https://apis.google.com; frame-src __AUTH_FRAME__; worker-src 'self'; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://apis.google.com https://www.googleapis.com "+hosts.join(' ')+";")
  .replace('<html lang="ru">','<html lang="en" data-web>')
  .replaceAll('Market Lens','TradingSketch');
const files = new Set(['index.html','web.js','browser-worker.js','icon.png']);
files.add('alert-sw.js');files.add('alerts.webmanifest');
await copyFile('ui/alerts.webmanifest',out+'/alerts.webmanifest');
await build({entryPoints:['ui/alert-sw.js'],bundle:true,format:'iife',target:'es2022',outfile:out+'/alert-sw.js'});
for(const [,name] of page.matchAll(/href="([\w-]+\.css)"/g)) files.add(name);
for(const file of files) {
  if(file.endsWith('.png')) await copyFile('ui/'+file,out+'/'+file);
  if(file.endsWith('.css')) {
    // Keep the installed desktop shell's compact breakpoint independent of web tablets.
    const css=await readFile('ui/'+file,'utf8');
    await writeFile(out+'/'+file, css.replace(/max-width:\s*700px/g,'max-width:599px').replace(/min-width:\s*701px/g,'min-width:600px'));
  }
}
const {FIREBASE_API_KEY:apiKey,FIREBASE_AUTH_DOMAIN:authDomain,FIREBASE_PROJECT_ID:projectId,FIREBASE_APP_ID:appId}=process.env;
if(authDomain && !/^[a-z0-9-]+\.firebaseapp\.com$/.test(authDomain)) throw Error('Invalid Firebase domain');
const config=apiKey && authDomain && projectId && appId ? {apiKey,authDomain,projectId,appId} : null;
if(config){
  await build({define:{WEB_AUTH_CONFIG:JSON.stringify(config)},entryPoints:['src/desktop-login.mts'],platform:'browser',format:'esm',target:'es2022',bundle:true,minify:true,outdir:out,legalComments:'inline'});
  await writeFile(out+'/desktop-login.html',(await readFile('ui/desktop-login.html','utf8')).replace('__AUTH_FRAME_HOST__',authDomain));
  await copyFile('ui/desktop-login.css',out+'/desktop-login.css');
  for(const ext of ['html','css','js'])files.add('desktop-login.'+ext);
}
const compiled=await build({define:{WEB_AUTH_CONFIG:JSON.stringify(config)},entryPoints:['src/web.mts','src/browser-worker.mts'],platform:'browser',format:'esm',target:'es2022',bundle:true,minify:true,outdir:out,legalComments:'inline',write:false});
for(const file of compiled.outputFiles) await writeFile(file.path,file.text.replaceAll('Market Lens','TradingSketch'));
page=page.replace('__AUTH_FRAME__', config?'https://'+authDomain:"'none'");
await writeFile(out+'/index.html',page);
if(process.argv.includes('--cloudflare')){
  const {readdir}=await import('node:fs/promises');
  await copyFile('scripts/cloudflare-headers',out+'/_headers');
  files.add('_headers');
  for(const entry of await readdir(out,{withFileTypes:true}))
    if(!entry.isFile()||!files.has(entry.name)) throw Error('Unexpected public asset: '+entry.name);
}
console.log('TradingSketch web build ready in '+out);
if(process.argv.includes('--serve')){
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png'};
  const {marketResponse}=await import('./market-proxy.mjs');
  const assets=new Map();
  const server=createServer(async(req,res)=>{
    if(req.url.startsWith('/api/market/')){
      const response=await marketResponse(req.url,req.method,req.headers['sec-fetch-site']);
      return res.writeHead(response.status,Object.fromEntries(response.headers)).end(Buffer.from(await response.arrayBuffer()));
    }
    const file=req.url.split('?')[0].slice(1)||'index.html';
    if(!files.has(file)) return res.writeHead(404).end();
    try {
      const path=out+'/'+file;
      const {mtimeNs}=await stat(path,{bigint:true});
      if(assets.get(file)?.mtimeNs!==mtimeNs){
        assets.set(file,{mtimeNs,get:webAsset(await readFile(path),types[extname(file)])});
      }
      const {status,headers,body}=assets.get(file).get(req.headers);
      res.writeHead(status,headers).end(body);
    } catch {res.writeHead(500).end();}
  });
  const port=Number(process.env.PORT||4173);
  function ready(port){
    const url='http://127.0.0.1:'+port;
    console.log(url);
    if(process.argv.includes('--open') && process.platform==='win32')
      execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],error=>{if(error) console.error(error.message);});
  }
  server.on('error',async error=>{
    if(error.code==='EADDRINUSE' && process.argv.includes('--open')){
      const current=await fetch('http://127.0.0.1:'+port+'/',{redirect:'error',signal:AbortSignal.timeout(2000)})
        .then(response=>response.text()).catch(()=>null);
      if(current===page) return ready(port);
    }
    console.error(error.message);
    process.exitCode=1;
  });
  server.listen(port,'127.0.0.1',()=>ready(server.address().port));
}
