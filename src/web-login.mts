import { openDialog, touchWeb } from './input-focus.mts';
import {bindProfile,authMessage,logout} from './user-profile.mts';
import {initializeApp} from 'firebase/app';
import {initializeAuth,indexedDBLocalPersistence,browserLocalPersistence,browserPopupRedirectResolver,
  GoogleAuthProvider,signInWithCredential,signInWithPopup,signInWithRedirect,getRedirectResult,signInWithEmailAndPassword,createUserWithEmailAndPassword,
  sendPasswordResetEmail,sendEmailVerification,setPersistence,browserSessionPersistence} from 'firebase/auth';
declare const WEB_AUTH_CONFIG: {apiKey:string;authDomain:string;projectId:string;appId:string} | null;
const config=WEB_AUTH_CONFIG;
import {appLanguage} from './i18n.ts';

const site='tradingsketch.web.app';
const hosted=location.origin==='https://'+site && document.documentElement.hasAttribute('data-web');
const mobileLogin=hosted && (touchWeb() || matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & {standalone?:boolean}).standalone || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
  (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1));
const pendingGoogle='ts-google-return';
export const auth=config?initializeAuth(initializeApp(hosted?{...config,authDomain:site}:config),{persistence:[indexedDBLocalPersistence,browserLocalPersistence,browserSessionPersistence]}):null;
if(auth)auth.languageCode=appLanguage;
const t=(en:string,ru:string)=>appLanguage==='ru'?ru:en;
const login=t('Log in','Войти'), signup=t('Sign up','Регистрация');
const retryGoogle=t('Google sign-in did not finish. Retry or use email.','Вход через Google не завершён. Повторите попытку или войдите по почте.');

async function bounded<T>(request:Promise<T>,ms:number){
  let timer:number|undefined;
  try {
    return await Promise.race([request,new Promise<never>((_,reject)=>{
      timer=window.setTimeout(()=>reject({code:'ts/google-timeout'}),ms);
    })]);
  } finally {clearTimeout(timer);}
}

// Consume each redirect once. Never initiate another redirect on page load.
export async function finishGoogleLogin(){
  if(!auth || !hosted || !sessionStorage.getItem(pendingGoogle))return;
  sessionStorage.removeItem(pendingGoogle);
  const waiting=showLogin(t('Completing Google sign-in…','Завершаем вход через Google…'),true);
  let message=retryGoogle;
  try {
    const result=await bounded(getRedirectResult(auth,browserPopupRedirectResolver),25000);
    if(result?.user || auth.currentUser){
      sessionStorage.setItem('ts-login','1');
      return;
    }
  }catch(error){
    if((error as {code?:string}).code!=='ts/google-timeout')message=authMessage(error);
  }
  finally {if(waiting.open)waiting.close();}
  if(!auth.currentUser && waiting.returnValue!=='dismiss')showLogin(message);
}

export function accountAction(close:()=>void){
  const button=document.createElement('button');
  button.type='button';
  button.id='login-action';
  if(!auth){button.hidden=true;return button;}
  button.textContent=auth.currentUser?t('Log out','Выйти'):login;
  button.onclick=async()=>{
    close();
    if(auth.currentUser) await logout(auth);
    else showLogin();
  };
  return button;
}

function showLogin(initialMessage='',waiting=false){
  if(!auth)throw Error('Sign-in is not configured');
  const client=auth;
  const dialog=document.createElement('dialog');
  dialog.id='ts-login';
  dialog.setAttribute('aria-labelledby','login-title');
  dialog.innerHTML=`<section>
    <header><button type="button" id="login-back" aria-label="${t('Back','Назад')}">←</button>
    <strong>TradingSketch</strong><button type="button" id="login-close" aria-label="${t('Close','Закрыть')}">×</button></header>
    <svg class="sketch" aria-hidden="true" viewBox="0 0 440 96" fill="none">
      <defs><pattern id="dots" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1" fill="#ffffff38"/></pattern>
      <linearGradient id="wave" x2="0" y2="1"><stop stop-color="#4ee5bb" stop-opacity=".25"/><stop offset="1" stop-color="#4ee5bb" stop-opacity="0"/></linearGradient></defs>
      <path fill="url(#dots)" d="M0 0h440v96H0z"/>
      <path d="M0 72 42 57 60 65 96 37 139 62 173 45 191 52 241 20 282 54 310 41 328 46 371 17" stroke="#61e3bf" stroke-width="2" stroke-linejoin="round"/>
      <path d="M0 72 42 57 60 65 96 37 139 62 173 45 191 52 241 20 282 54 310 41 328 46 371 17V96H0Z" fill="url(#wave)"/>
      <path d="M371 17H440M96 37H216" stroke="#61e3bf" stroke-dasharray="3 4"/>
      <circle cx="371" cy="17" r="10" fill="#61e3bf33"/><circle cx="371" cy="17" r="4" fill="#61e3bf"/>
    </svg>
    <form><h1 id="login-title"></h1>
    <div id="login-methods"><button type="button" id="google-login"><b>G</b> ${t('Continue with Google','Продолжить с Google')}</button>
    <div class="login-or">${t('or','или')}</div>
    <button type="button" id="email-login">${t('Continue with email','Продолжить с почтой')}</button></div>
    <fieldset hidden>
    <label>${t('Email','Электронная почта')}<input type="email" name="email" autocomplete="username" required></label>
    <label>${t('Password','Пароль')}<input type="password" name="password" autocomplete="current-password" required></label>
    <button id="recover" type="button">${t('Forgot password?','Забыли пароль?')}</button>
    <label class="remember"><input name="remember" type="checkbox" checked> ${t('Remember me','Запомнить меня')}</label>
    <button id="login-submit"></button></fieldset>
    <p role="status"></p></form><footer><span></span> <button type="button" id="login-switch"></button></footer></section>`;
  document.body.append(dialog);
  const form=dialog.querySelector('form')!;
  const el=(id:string)=>dialog.querySelector<HTMLButtonElement>('#'+id)!;
  const fields=form.querySelector('fieldset')!;
  const email=form.querySelector<HTMLInputElement>('[name=email]')!;
  const password=form.querySelector<HTMLInputElement>('[name=password]')!;
  const status=form.querySelector('p')!;
  let create=false,busy=false;
  function display(edit:boolean){
    status.textContent='';
    fields.hidden=fields.disabled=!edit;
    dialog.classList.toggle('editing',edit);
    el('login-back').style.visibility=edit?'visible':'hidden';
    el('login-methods').hidden=edit;
    el('recover').hidden=create;
    password.value='';
    password.autocomplete=create?'new-password':'current-password';
    el('login-title').textContent=el('login-submit').textContent=create?signup:login;
    dialog.querySelector('footer span')!.textContent=create?t('Already registered?','Уже есть аккаунт?'):t('No account yet?','Нет аккаунта?');
    el('login-switch').textContent=create?login:signup;
    if(edit && !touchWeb()) email.focus();
  }
  async function run(action:()=>Promise<unknown>){
    if(busy)return;
    busy=true;
    status.textContent=t('Please wait…','Подождите…');
    try { await action(); if(client.currentUser && dialog.open)dialog.close(); }
    catch(error){
      const code=(error as {code?:string}).code;
      if(code==='ts/google-timeout'){status.textContent=retryGoogle;return;}
      const reason=String(error).match(/desktop-google-(busy|timeout|browser|listener)/)?.[1];
      if(reason){
        status.textContent=reason==='busy'?t('Finish signing in in the browser tab already open.','Завершите вход в уже открытой вкладке браузера.'):
          reason==='timeout'?t('Sign-in timed out. Start again.','Время входа истекло. Нажмите Google ещё раз.'):
          t('Cannot start browser sign-in. Try email.','Не удалось открыть вход через браузер. Попробуйте почту.');
        return;
      }
      status.textContent=authMessage(error);
    } finally {busy=false;}
  }
  el('login-close').onclick=()=>dialog.close('dismiss');
  dialog.onclose=()=>dialog.remove();
  el('login-switch').onclick=()=>{if(!busy){create=!create;display(false);}};
  el('login-back').onclick=()=>{if(!busy)display(false);};
  el('email-login').onclick=()=>{if(!busy)display(true);};
  el('google-login').onclick=()=>run(async()=>{
    if(!window.desktopGoogle){
      const google=new GoogleAuthProvider();
      if(!mobileLogin)return bounded(signInWithPopup(client,google,browserPopupRedirectResolver),120000);
      status.textContent=t('Opening Google…','Открываем Google…');
      sessionStorage.setItem(pendingGoogle,'1');
      try{
        return await bounded(signInWithRedirect(client,google,browserPopupRedirectResolver),20000);
      }catch(error){
        sessionStorage.removeItem(pendingGoogle);
        throw error;
      }
    }
    status.textContent=t('Click Continue with Google in the browser, then choose your account.','В браузере нажмите «Продолжить с Google» и выберите аккаунт.');
    const token=await window.desktopGoogle();
    if(!dialog.open || !token){await window.googleFailed();return;}
    status.textContent=t('Confirming Google sign-in…','Подтверждаем вход через Google…');
    try {return await signInWithCredential(client,GoogleAuthProvider.credential(token));}
    catch(error){await window.googleFailed();throw error;}
  });
  el('recover').onclick=()=>{if(email.reportValidity())void run(async()=>{
    await sendPasswordResetEmail(client,email.value.trim());
    status.textContent=t('Check your inbox.','Проверьте почту.');
  });};
  form.onsubmit=e=>{
    e.preventDefault();
    void run(async()=>{
      const persist=form.querySelector<HTMLInputElement>('[name=remember]')!.checked;
      await setPersistence(client,persist?indexedDBLocalPersistence:browserSessionPersistence);
      const result=await (create?createUserWithEmailAndPassword:signInWithEmailAndPassword)(client,email.value.trim(),password.value);
      if(create)await sendEmailVerification(result.user).catch(()=>{});
    });
  };
  display(false);
  status.textContent=initialMessage;
  if(waiting){busy=true;el('login-methods').hidden=true;}
  openDialog(dialog);
  return dialog;
}

export function createProfileMenu(fullscreen?:()=>void){
  const ru=appLanguage==='ru';
  const byId=(id:string)=>document.getElementById(id)!;
  const guest=document.createElement('button');
  guest.id='web-profile';
  guest.type='button';
  guest.title=auth?.currentUser?.email || (ru?'Профиль':'Profile');
  guest.setAttribute('aria-label',guest.title);
  const profile=document.createElement('div');
  profile.id='web-profile-menu';
  profile.popover='auto';
  const icon=(path:string)=>`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  profile.innerHTML='<strong>'+icon('M2 17 9 5l4 7 3-4 6 10H11l-2-4')+'TradingSketch</strong>';
  const action=accountAction(()=>profile.hidePopover());
  action.insertAdjacentHTML('afterbegin',icon(auth?.currentUser?'M10 3H4v18h6M9 12h13m-5-5 5 5-5 5':'M14 3h6v18h-6M2 12h13m-5-5 5 5-5 5'));
  if(auth?.currentUser){
    const identity=document.createElement('div');
    identity.innerHTML='<b></b><span></span>';
    identity.firstElementChild!.textContent=guest.title[0].toUpperCase();
    identity.lastElementChild!.textContent=guest.title;
    identity.title=guest.title;
    profile.append(identity);
  } else profile.append(action);
  function row(target:string,label:string,path:string,hint=''){
    const item=document.createElement('button');
    item.type='button';
    item.innerHTML=icon(path)+label+'<small>'+hint+'</small>';
    item.onclick=()=>{profile.hidePopover();byId(target).click();};
    profile.append(item);
    return item;
  }
  profile.append(document.createElement('hr'));
  row('appearance',ru?'Настройки графика':'Chart settings','M7 3h10l5 9-5 9H7l-5-9z M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0');
  row('language-button',ru?'Язык':'Language','M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20',ru?'Русский ›':'English ›');
  row('chart-shortcuts-button',ru?'Горячие клавиши':'Keyboard shortcuts','M2 5h20v14H2zM6 9h1m3 0h1m3 0h1m3 0h.1M6 12h1m3 0h1m3 0h1m3 0h.1M8 16h8','?');
  if(fullscreen && document.fullscreenEnabled){
    const full=row('web-fullscreen',ru?'Полноэкранный режим':'Full screen','M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6');
    full.onclick=()=>{profile.hidePopover();fullscreen();};
  }
  if(auth?.currentUser){
    action.classList.add('account-logout');
    profile.append(document.createElement('hr'),action);
  }
  guest.popoverTargetElement=profile;
  if(auth?.currentUser) guest.textContent=guest.title[0].toUpperCase();
  else guest.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0Z"/></svg>';
  if(auth?.currentUser)bindProfile(auth,auth?.currentUser,guest,profile);
  if(!auth?.currentUser&&sessionStorage.getItem('ts-expired')){
    sessionStorage.removeItem('ts-expired');
    const notice=document.createElement('dialog');
    notice.textContent=t('Session ended. Please sign in again. ','Сеанс завершён. Войдите заново. ');
    const ok=document.createElement('button');ok.textContent='OK';ok.onclick=()=>notice.close();notice.append(ok);
    document.body.append(notice);notice.onclose=()=>notice.remove();openDialog(notice);
  }
  return {guest,profile};
}
