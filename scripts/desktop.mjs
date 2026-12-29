import {build} from 'esbuild';
const {FIREBASE_API_KEY:apiKey,FIREBASE_AUTH_DOMAIN:authDomain,FIREBASE_PROJECT_ID:projectId,FIREBASE_APP_ID:appId}=process.env;
if(authDomain && !/^[a-z0-9-]+\.firebaseapp\.com$/.test(authDomain)) throw Error('Invalid Firebase domain');
const config=apiKey && authDomain && projectId && appId ? {apiKey,authDomain,projectId,appId} : null;
if (process.argv.includes('--require-auth') &&
    (!config || authDomain !== projectId + '.firebaseapp.com' || !apiKey.trim() || !appId.trim())) {
  throw Error('Windows release requires a complete Firebase web configuration for the same project.');
}
await build({entryPoints:['src/desktop.mts'],define:{WEB_AUTH_CONFIG:JSON.stringify(config)},bundle:true,minify:true,platform:'browser',target:'chrome150',outfile:'dist/ui.js',legalComments:'inline'});
