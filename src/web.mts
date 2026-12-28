import {createBrowserPlatform} from './browser-market.ts';
import {startChart} from './renderer.mts';
import {mountWebHeader} from './web-header.mts';
import {browserAlerts} from './web-alerts.mts';

import {auth} from './web-login.mts';
import {onAuthStateChanged} from 'firebase/auth';
import {guestStorage,profileStorage,loginInstrument} from './web-profile.ts';
import {usePreferences} from './preferences.ts';

let mounted:string|undefined;
function mount(user:import("firebase/auth").User|null){
  const uid=user?.uid??'';
  if(mounted!==undefined){
    if(uid!==mounted) {
      sessionStorage.removeItem('language-switch-viewports');
      sessionStorage.setItem('ts-login','1');
      location.reload();
    }
    return;
  }
  mounted=uid;
  const storage=uid?profileStorage(localStorage,uid):guestStorage(localStorage);
  usePreferences(storage);
  const worker=new URL('./browser-worker.js',import.meta.url);
  if(uid) worker.searchParams.set('profile',uid);
  const {platform,dispose}=createBrowserPlatform(worker,browserAlerts(uid));
  window.addEventListener('pagehide',event=>{ if(!event.persisted) dispose(); });
  window.addEventListener('pageshow',event=>{if(event.persisted) location.reload();});
  const login=!!uid && (sessionStorage.getItem('ts-login') || !storage.getItem('workspace-chart-tabs'));
  sessionStorage.removeItem('ts-login');
  startChart({...platform,accountId:uid||undefined,preferences:storage},mountWebHeader,login?loginInstrument(storage):undefined);
}
if(auth) onAuthStateChanged(auth,mount); else mount(null);
