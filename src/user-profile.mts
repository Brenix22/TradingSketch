import { openDialog } from './input-focus.mts';
import {eraseWorkspace} from './firestore-sync.mts';
import {localData} from './local-data.ts';
import {type Auth,type User,EmailAuthProvider,GoogleAuthProvider,reauthenticateWithCredential,reauthenticateWithPopup,browserPopupRedirectResolver,
 updateProfile,updatePassword,verifyBeforeUpdateEmail,sendEmailVerification,deleteUser,signOut,reload} from 'firebase/auth';
import {appLanguage} from './i18n.ts';
import {sessions} from './user-sessions.mts';
const t=(en:string,ru:string)=>appLanguage==='ru'?ru:en;
const expired=['auth/user-token-expired','auth/invalid-user-token','auth/user-disabled','auth/user-not-found'];
export function authMessage(error:unknown){
 const code=(error as {code?:string})?.code??'';
 if(expired.includes(code))return t('Session expired. Sign in again.','Сеанс завершён. Войдите снова.');
 switch(code){
 case 'auth/invalid-email':return t('Enter a valid email address.','Проверьте адрес почты.');
 case 'auth/invalid-credential':case 'auth/wrong-password':return t('Check your email and password.','Проверьте почту и пароль.');
 case 'auth/weak-password':case 'auth/password-does-not-meet-requirements':return t('Choose a stronger password with at least six characters.','Выберите более сложный пароль от шести символов.');
 case 'auth/email-already-in-use':return t('Email already registered.','Эта почта уже зарегистрирована.');
 case 'auth/user-mismatch':return t('Choose the Google account you signed in with.','Выберите тот же аккаунт Google.');
 case 'auth/network-request-failed':case 'unavailable':return t('Check your connection and retry.','Проверьте подключение и повторите попытку.');
 case 'auth/too-many-requests':return t('Too many requests. Try again later.','Слишком много попыток. Попробуйте позже.');
 case 'auth/requires-recent-login':return t('Sign in again before continuing.','Войдите заново для подтверждения.');
 case 'auth/popup-blocked':return t('Allow pop-ups to sign in.','Разрешите всплывающие окна.');
 case 'auth/popup-closed-by-user':return t('Sign-in cancelled.','Вход отменён.');
 default:return t('Could not complete the request. Try again.','Не удалось выполнить запрос. Повторите попытку.');
 }
}
export async function logout(auth:Auth){
 await sessions.leave();
 await signOut(auth);
}
function face(el:HTMLElement,user:User){
 el.replaceChildren();
 const initial=(user.displayName||user.email||'?').slice(0,1).toUpperCase();
 el.textContent=initial;
 const local=localStorage.getItem('ts.avatar.'+user.uid);
 if(local?.startsWith('data:image/jpeg;base64,')){
  const img=new Image();img.alt='';img.className='ts-photo';img.src=local;el.replaceChildren(img);return;
 }
 if(user.photoURL?.startsWith('https://lh3.googleusercontent.com/')){
  const img=new Image();img.alt='';img.referrerPolicy='no-referrer';img.className='ts-photo';
  img.onerror=()=>el.textContent=initial;
  img.src=user.photoURL;el.replaceChildren(img);
 }
}
export function bindProfile(auth:Auth,user:User,guest:HTMLButtonElement,menu:HTMLElement){
 const identity=menu.querySelector('div')!;
 const refresh=()=>{
  guest.title=user.displayName||user.email||t('Profile','Профиль');
  guest.setAttribute('aria-label',guest.title);
  face(guest,user);face(identity.querySelector('b')!,user);
  identity.querySelector('span')!.textContent=guest.title;
  identity.title=t('Edit profile','Изменить профиль');
 };
 refresh();
 window.addEventListener('ts-avatar-change',refresh);
 window.addEventListener('storage',e=>{if(e.key==='ts.avatar.'+user.uid)refresh()});
 identity.tabIndex=0;identity.role='button';identity.className='ts-identity';
 identity.onclick=()=>{menu.hidePopover();openSettings(auth,user,refresh)};
 identity.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();identity.click()}};
 if(!sessions.started)sessions.start(user,async()=>{
  sessionStorage.setItem('ts-expired','1');await signOut(auth);
 });
}
function openSettings(auth:Auth,user:User,refresh:()=>void){
 const dialog=document.createElement('dialog');dialog.id='ts-settings';
 dialog.innerHTML=`<header><strong>TradingSketch</strong><button aria-label="${t('Close','Закрыть')}" data-close>×</button></header>
 <nav></nav><section></section><p role="status" aria-live="polite"></p>`;
 document.body.append(dialog);
 const area=dialog.querySelector('section')!,status=dialog.querySelector('p')!,nav=dialog.querySelector('nav')!;
 let busy=false,tab=0;
 const close=()=>{if(!busy)dialog.close()};
 dialog.querySelector('button')!.onclick=close;
 dialog.oncancel=e=>{if(busy)e.preventDefault()};
 dialog.onclose=()=>{sessions.changed=undefined;dialog.remove()};
 const msg=(value:string)=>{status.textContent=value};
 async function run(fn:()=>Promise<void>){
  if(busy||auth.currentUser?.uid!==user.uid)return;
  busy=true;dialog.setAttribute('aria-busy','true');msg(t('Please wait…','Подождите…'));
  try{await fn()}catch(err){msg(authMessage(err))}
  finally{busy=false;dialog.removeAttribute('aria-busy');area.querySelectorAll<HTMLInputElement>('input[type=password]').forEach(x=>x.value='')}
 }
 function button(label:string,fn:()=>Promise<void>,cls='',parent:HTMLElement=area){
  const b=document.createElement('button');b.type='button';b.textContent=label;b.className=cls;b.onclick=()=>void run(fn);parent.append(b);return b;
 }
 function text(value:string){const el=document.createElement('p');el.textContent=value;area.append(el)}
 function input(title:string,type='text',value=''){
  const l=document.createElement('label'),i=document.createElement('input');
  i.type=type;i.required=true;i.value=value;i.autocomplete='off';l.textContent=title;l.append(i);area.append(l);return i;
 }
 const google=user.providerData.find(x=>x.providerId==='google.com');
 const hasPassword=user.providerData.some(x=>x.providerId==='password');
 function render(){
  area.replaceChildren();msg('');
  Array.from(nav.children).forEach((el,i)=>el.setAttribute('aria-pressed',String(i===tab)));
  if(tab===0){
   const avatar=document.createElement('b');avatar.className='ts-avatar';area.append(avatar);face(avatar,user);
   const file=document.createElement('input');file.type='file';file.accept='image/png,image/jpeg,image/webp';file.hidden=true;
   area.append(file);
   let localPhoto:string|null|undefined;
   file.onchange=async()=>{
    const blob=file.files?.[0];if(!blob)return;
    try{
     if(blob.size>5000000||!['image/png','image/jpeg','image/webp'].includes(blob.type))throw Error();
     const src=await createImageBitmap(blob);
     const side=Math.min(src.width,src.height),canvas=document.createElement('canvas');
     canvas.width=canvas.height=144;
     canvas.getContext('2d')!.drawImage(src,(src.width-side)/2,(src.height-side)/2,side,side,0,0,144,144);src.close();
     localPhoto=canvas.toDataURL('image/jpeg',.85);
     const preview=new Image();preview.className='ts-photo';preview.src=localPhoto;avatar.replaceChildren(preview);
     msg(t('Save your profile to apply this photo.','Сохраните профиль, чтобы применить фото.'));
    }catch{msg(t('Choose a PNG, JPEG or WebP under 5 MB.','Выберите PNG, JPEG или WebP до 5 МБ.'))}
   };
   button(t('Choose photo on this device','Выбрать фото на устройстве'),async()=>{file.click();msg('')});
   const name=input(t('Display name','Никнейм'),'text',user.displayName??'');name.maxLength=40;
   const photo=document.createElement('input');photo.value=user.photoURL??'';
   photo.required=false;
   if(google?.photoURL)button(t('Use Google photo','Фото из Google'),async()=>{localPhoto=null;photo.value=google.photoURL!;msg(t('Save to use Google photo.','Сохраните, чтобы применить фото Google.'))});
   button(t('Use initials','Показывать инициалы'),async()=>{localPhoto=null;photo.value='';msg(t('Save to use initials.','Сохраните, чтобы применить инициалы.'))});
   button(t('Save profile','Сохранить профиль'),async()=>{
    if(!name.value.trim())return msg(t('Enter a name.','Введите имя.'));
    if(photo.value&&!/^https:\/\/lh3\.googleusercontent\.com\//.test(photo.value))return msg(t('Use an image from lh3.googleusercontent.com.','Укажите фото с lh3.googleusercontent.com.'));
    await updateProfile(user,{displayName:name.value.trim(),photoURL:photo.value||null});
    if(localPhoto===null)localStorage.removeItem('ts.avatar.'+user.uid);
    else if(localPhoto)localStorage.setItem('ts.avatar.'+user.uid,localPhoto);
    if(localPhoto!==undefined)window.dispatchEvent(new Event('ts-rule-change'));
    refresh();render();msg(t('Profile saved.','Профиль сохранён.'));
   },'primary');
   text(user.email??'');
   text(user.emailVerified?t('Email verified','Почта подтверждена'):t('Email not verified','Почта не подтверждена'));
   if(!user.emailVerified)button(t('Send verification link','Отправить ссылку подтверждения'),async()=>{
    await sendEmailVerification(user);msg(t('Check your inbox and spam folder.','Проверьте почту и папку «Спам».'));
   });
   button(t('Refresh status','Обновить статус'),async()=>{await reload(user);refresh();render()});
  }else if(tab===1){
   text(user.email??'');
   if(hasPassword||!google){
    button(t('Change email','Изменить почту'),async()=>edit('email'));
   }else text(t('Manage your Google email and password in your Google account.','Почта и пароль Google меняются в аккаунте Google.'));
   button(hasPassword?t('Change password','Изменить пароль'):t('Set a TradingSketch password','Создать пароль TradingSketch'),async()=>edit('password'));
   button(t('Delete account','Удалить аккаунт'),async()=>edit('delete'),'danger');
  }else if(tab===2){
   sessions.render(area,button,text,msg);
  }else{
   text(t('Data on this device','Данные на этом устройстве'));
   text(t('Connect your main device first. Offline edits stay local until you reconnect. Changes sync automatically. Resolve conflicts here.','Сначала подключите основное устройство. Правки без сети сохранятся здесь. Изменения синхронизируются автоматически. Здесь можно разрешить конфликты.'));
   button(t('Cloud sync','Облачная синхронизация'),async()=>{
    const entry=document.getElementById('workspace-account');if(!entry)throw Error();
    dialog.close();entry.click();
   });
   const info=document.createElement('p');info.className='data-summary';area.append(info);
   const report=async()=>{
    const result=await localData(user.uid);
    if(auth.currentUser?.uid!==user.uid||!info.isConnected)return;
    const {drawings,instruments,preferences,pending,deletions}=result;
    info.textContent=t('Drawings','Рисунки')+' · '+drawings+'\n'+t('Markets with drawings','Рынки с рисунками')+' · '+instruments+'\n'+t('Settings records','Записи настроек')+' · '+preferences+'\n'+t('Local changes','Локальные изменения')+' · '+pending+' ('+t('deletions','удалений')+' · '+deletions+')';
    return result.backup;
   };
   const failed=()=>t('Could not read local data. Try again.','Не удалось прочитать данные. Попробуйте ещё раз.');
   void report().catch(()=>{info.textContent=failed()});
   text(t('The JSON copy may include private notes and indicator code. Keep it safe.','В JSON могут быть личные заметки и код индикаторов. Храните копию в надёжном месте.'));
   button(t('Download a copy','Скачать копию'),async()=>{
    try{
     const copy=await report();if(!copy)return;
     const a=document.createElement('a');
     a.href=URL.createObjectURL(new Blob([JSON.stringify(copy)],{type:'application/json'}));
     a.download='TradingSketch-'+copy.created.replace(/[:.]/g,'-')+'.json';
     a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);msg('');
    }catch{msg(failed())}
   },'primary');
  }
 }

 function edit(kind:'email'|'password'|'delete'){
  area.replaceChildren();msg('');
  button(t('← Back','← Назад'),async()=>render());
  if(kind==='delete')text(t('This permanently deletes your account and cloud workspace. Local drawings remain on each device. A new account cannot access them.','Аккаунт и облачные данные будут удалены навсегда. Рисунки останутся на устройствах. Новый аккаунт не получит к ним доступ.'));
  const next=kind==='email'?input(t('New email','Новая почта'),'email'):kind==='password'?input(t('New password','Новый пароль'),'password'):input(t('Type DELETE to confirm','Введите DELETE для подтверждения'));
  const check=kind==='password'?input(t('Repeat password','Повторите пароль'),'password'):null;
  if(check){next.minLength=6;next.autocomplete=check.autocomplete='new-password'}
  const current=hasPassword?input(t('Current password','Текущий пароль'),'password'):null;
  if(current)current.autocomplete='current-password';
  else text(t('Confirm your identity with Google.','Подтвердите личность через Google.'));
  button(kind==='delete'?t('Permanently delete','Удалить навсегда'):kind==='email'?t('Verify new email','Подтвердить новую почту'):t('Save password','Сохранить пароль'),async()=>{
   if(!next.reportValidity()||current&&!current.reportValidity()){msg('');return}
   if(check&&check.value!==next.value)return msg(t('Passwords do not match.','Пароли не совпадают.'));
   if(kind==='delete'&&next.value!=='DELETE')return msg(t('Type DELETE.','Введите DELETE.'));
   const value=next.value;
   if(current)await reauthenticateWithCredential(user,EmailAuthProvider.credential(user.email!,current.value));
   else if(window.desktopGoogle){
    const token=await window.desktopGoogle();
    try{await reauthenticateWithCredential(user,GoogleAuthProvider.credential(token));await window.googleConfirmed()}
    catch(e){await window.googleFailed();throw e}
   }else await reauthenticateWithPopup(user,new GoogleAuthProvider(),browserPopupRedirectResolver);
   if(kind==='email'){
    await verifyBeforeUpdateEmail(user,value.trim());
    render();msg(t('Follow the link sent to your new email, then sign in again.','Откройте ссылку в письме на новом адресе и войдите заново.'));
   }else if(kind==='password'){
    await updatePassword(user,value);await reload(user);render();msg(t('Password saved.','Пароль сохранён.'));
   }else{
    await eraseWorkspace(user.uid);await sessions.clear();await deleteUser(user);localStorage.removeItem('ts.avatar.'+user.uid);localStorage.removeItem('ts.shared.v1.'+user.uid);dialog.close();
   }
  },kind==='delete'?'danger':'primary');
 }
 [t('Profile','Профиль'),t('Security','Безопасность'),t('Sessions','Сеансы'),t('Data','Данные')].forEach((label,i)=>{
  const b=document.createElement('button');b.textContent=label;b.onclick=()=>{if(!busy){tab=i;render()}};nav.append(b);
 });
 sessions.changed=()=>{if(tab===2&&!busy)render()};
 render();openDialog(dialog);
}
