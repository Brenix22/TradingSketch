import {initializeApp} from 'firebase/app';
import {initializeAuth,indexedDBLocalPersistence,browserLocalPersistence,browserPopupRedirectResolver,
  GoogleAuthProvider,signInWithPopup,signInWithEmailAndPassword,createUserWithEmailAndPassword,
  sendPasswordResetEmail,signOut,setPersistence,browserSessionPersistence} from 'firebase/auth';
declare const WEB_AUTH_CONFIG: {apiKey:string;authDomain:string;projectId:string;appId:string} | null;
const config=WEB_AUTH_CONFIG;
import {appLanguage} from './i18n.ts';

export const auth=config?initializeAuth(initializeApp(config),{persistence:[indexedDBLocalPersistence,browserLocalPersistence,browserSessionPersistence]}):null;
if(auth) auth.languageCode=appLanguage;
const t=(en:string,ru:string)=>appLanguage==='ru'?ru:en;
const login=t('Log in','Войти'), signup=t('Sign up','Регистрация');

export function accountAction(close:()=>void){
  const client=auth;
  const button=document.createElement('button');
  button.type='button';
  button.id='login-action';
  if(!client){button.hidden=true;return button;}
  button.textContent=client.currentUser?t('Log out','Выйти'):login;
  button.onclick=async()=>{
    close();
    if(client.currentUser) await signOut(client);
    else showLogin(client);
  };
  return button;
}

function showLogin(auth:import("firebase/auth").Auth){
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
    if(edit) email.focus();
  }
  async function run(action:()=>Promise<unknown>){
    if(busy)return;
    busy=true;
    status.textContent=t('Please wait…','Подождите…');
    try { await action(); }
    catch(error){
      const code=(error as {code?:string}).code;
      status.textContent=code==='auth/popup-closed-by-user'?'':code==='auth/invalid-credential'?t('Check your email and password.','Проверьте почту и пароль.'):
        code==='auth/weak-password'?t('Use at least six characters.','Нужно не менее шести символов.'):
        code==='auth/email-already-in-use'?t('Email already registered.','Эта почта уже зарегистрирована.'):
        t('Could not complete the request.','Не удалось выполнить запрос.')+' '+(code??'');
    } finally {busy=false;}
  }
  el('login-close').onclick=()=>dialog.close();
  dialog.onclose=()=>dialog.remove();
  el('login-switch').onclick=()=>{if(!busy){create=!create;display(false);}};
  el('login-back').onclick=()=>{if(!busy)display(false);};
  el('email-login').onclick=()=>display(true);
  el('google-login').onclick=()=>run(()=>signInWithPopup(auth,new GoogleAuthProvider(),browserPopupRedirectResolver));
  el('recover').onclick=()=>{if(email.reportValidity())void run(async()=>{
    await sendPasswordResetEmail(auth,email.value.trim());
    status.textContent=t('Check your inbox.','Проверьте почту.');
  });};
  form.onsubmit=e=>{
    e.preventDefault();
    void run(async()=>{
      const persist=form.querySelector<HTMLInputElement>('[name=remember]')!.checked;
      await setPersistence(auth,persist?indexedDBLocalPersistence:browserSessionPersistence);
      await (create?createUserWithEmailAndPassword:signInWithEmailAndPassword)(auth,email.value.trim(),password.value);
    });
  };
  display(false);
  dialog.showModal();
}
