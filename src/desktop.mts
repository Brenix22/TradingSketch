import { copyPrice } from './clipboard.ts';
import type { ChartPlatform } from './platform.ts';
import { startChart } from './renderer.mts';
import type { SyncTransport } from './sync-model.ts';
import { appLanguage, type AppLanguage } from './i18n.ts';
import { auth, createProfileMenu } from './web-login.mts';
import { onAuthStateChanged } from 'firebase/auth';
import { guestStorage, loginInstrument, profileStorage } from './web-profile.ts';

import type { DesktopDrawingCloseApi } from './model.ts';

type DesktopBridge = Omit<ChartPlatform, 'copyPrice' | 'drawingClose' | 'preferences'> & { drawingClose: DesktopDrawingCloseApi };
declare global { interface Window extends DesktopBridge {
  googleConfirmed():Promise<void>;
  googleFailed():Promise<void>;
  desktopGoogle(): Promise<string>;
  selectProfile(uid:string|null): Promise<boolean>;
  reloadProfile(): Promise<void>;
  account?: SyncTransport & { enabled():Promise<boolean> };
  setNativeLanguage?(language:AppLanguage):Promise<void>;
} }

// Only this entry point reads the isolated preload bridge.
const { market, priceAlerts, drawingClose, exportImage } = window;
if (!market || !priceAlerts || !drawingClose || !exportImage) {
  throw new Error('Desktop bridge unavailable');
}
const account = window.account;
void window.setNativeLanguage?.(appLanguage).catch(()=>{});
const platform = { market, priceAlerts, drawingClose, exportImage, copyPrice };

let mounted:string|null|undefined;
function retryDialog(retry:()=>Promise<void>){
  const dialog=document.createElement('dialog');
  const message=document.createElement('p'), button=document.createElement('button');
  message.textContent=appLanguage==='ru'?'Не удалось открыть профиль. Локальные данные сохранены отдельно.':'Could not open the profile. Local data stays separate.';
  button.textContent=appLanguage==='ru'?'Повторить':'Retry';
  button.onclick=()=>{dialog.remove();void retry().catch(()=>retryDialog(retry));};
  dialog.oncancel=event=>event.preventDefault();
  dialog.append(message,button);
  document.body.append(dialog);
  dialog.showModal();
}

async function openProfile(uid:string|null){
  if(mounted!==undefined){
    if(uid!==mounted){
      sessionStorage.removeItem('language-switch-viewports');
      sessionStorage.setItem('ts-login','1');
      // The main process asks the current drawing workspace to flush before reloading.
      await window.reloadProfile();
    }
    return;
  }
  const separate=await window.selectProfile(uid);
  const enabled=!uid && !separate && account && await account.enabled().catch(()=>false);
  if((auth?.currentUser?.uid??null)!==uid) return;
  mounted=uid;
  const storage=uid?profileStorage(localStorage,uid):guestStorage(localStorage,separate);
  const login=!!uid && (sessionStorage.getItem('ts-login') || !storage.getItem('workspace-chart-tabs'));
  sessionStorage.removeItem('ts-login');
  startChart({...platform,accountId:uid||undefined,preferences:storage,accountSync:enabled?account:undefined},
    undefined,login?loginInstrument(storage):undefined);
  const {guest,profile}=createProfileMenu();
  document.querySelector('.tab-strip')!.prepend(guest,profile);
}
if(auth)onAuthStateChanged(auth,user=>{
  void openProfile(user?.uid??null).catch(()=>retryDialog(()=>window.reloadProfile()));
}); else void openProfile(null);
