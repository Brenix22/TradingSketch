import {appLanguage} from './i18n.ts';
import {auth,accountAction} from './web-login.mts';

export function mountWebHeader(compact:()=>void) {
  const byId=(id:string)=>document.getElementById(id)!;
  const header=document.querySelector<HTMLElement>('.app-header')!;
  const menu=byId('header-menu'),more=byId('header-more');
  const workspace=byId('workspaces-button'), label=workspace.querySelector('span')!;
  const history=header.querySelector('.chart-history-actions')!;
  const bar=history.parentElement!;
  const options=header.querySelector('.chart-options')!;
  const snapshot=byId('snapshot');
  const ru=appLanguage==='ru';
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
  if(document.fullscreenEnabled){
    const full=row('web-fullscreen',ru?'Полноэкранный режим':'Full screen','M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6');
    full.onclick=()=>{profile.hidePopover();screen.click();};
  }
  if(auth?.currentUser)profile.append(document.createElement('hr'),action);
  guest.popoverTargetElement=profile;
  if(auth?.currentUser) guest.textContent=guest.title[0].toUpperCase();
  else guest.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0Z"/></svg>';
  const type=header.querySelector('.chart-type-control')!;
  const glyph=document.createElementNS('http://www.w3.org/2000/svg','svg');
  glyph.setAttribute('viewBox','0 0 24 24');
  glyph.setAttribute('aria-hidden','true');
  const typeSelect=byId('chart-type') as HTMLSelectElement;
  function drawType(){
    const paths:Record<string,string>={
      candlestick:'M7 2v4m0 11v5M4 6h6v11H4zM17 2v7m0 6v7M14 9h6v6h-6z',
      ohlc:'M7 3v18M3 8h4m0 7h4M17 2v18M13 13h4m0-7h4',
      line:'M2 19l7-10 5 5 8-11',area:'M2 19l7-10 5 5 8-11v18H2z'
    };
    glyph.innerHTML='<path fill="none" stroke="currentColor" stroke-width="1.5" d="'+paths[typeSelect.value]+'"/>';
  }
  typeSelect.addEventListener('change',drawType);
  drawType();
  type.append(glyph);
  const originalTitle=label.textContent,originalMore=more.textContent;
  let workspaceName=ru?'Без названия':'Untitled';
  const screen=document.createElement('button');
  screen.type='button';
  screen.id='web-fullscreen';
  screen.title=ru?'На весь экран':'Full screen';
  screen.setAttribute('aria-label',screen.title);
  screen.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg>';
  screen.onclick=async()=>{
    try {
      if(document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { screen.title=ru?'Полноэкранный режим недоступен':'Full screen unavailable'; }
  };
  document.addEventListener('fullscreenchange',()=>screen.setAttribute('aria-pressed',String(!!document.fullscreenElement)));
  const desktop=matchMedia('(min-width: 600px) and (min-height: 521px), (min-width: 1001px)');
  const narrow=matchMedia('(max-width: 960px)');
  const phone=matchMedia('(max-width: 510px)');
  const slots=new Map<Element,Comment>();
  function move(el:Element,parent:Element,before:Element|null=null) {
    if(!slots.has(el)){
      const mark=document.createComment('web slot');
      el.before(mark);
      slots.set(el,mark);
    }
    parent.insertBefore(el,before);
  }
  workspace.addEventListener('workspace-selected',e=>{
    workspaceName=(e as CustomEvent<string>).detail;
    if(desktop.matches) label.textContent=workspaceName;
  });
  function layout(){
    menu.hidePopover();
    if(profile.isConnected) profile.hidePopover();
    guest.remove();
    profile.remove();
    screen.remove();
    for(const [el,mark] of slots) mark.replaceWith(el);
    slots.clear();
    label.textContent=originalTitle;
    more.textContent=originalMore;
    if(!desktop.matches) {
      compact();
      menu.prepend(guest,profile);
      return;
    }
    label.textContent=workspaceName;
    more.hidden=false;
    more.textContent='•••';
    bar.append(options,history);
    move(byId('alerts-button'),bar,history);
    for(const id of ['layout-button','layout-menu','workspaces-button']) move(byId(id),snapshot.parentElement!,snapshot);
    if(document.fullscreenEnabled) snapshot.after(screen);
    for(const id of ['latest','average','appearance','import']) move(byId(id),menu);
    if(narrow.matches) {
      move(history,menu,menu.firstElementChild);
      move(options,menu,menu.firstElementChild);
    }
    const account=byId('workspace-account');
    header.prepend(guest,profile);
    if(account) move(account,profile);
    move(header.querySelector('.quote')!,menu,menu.firstElementChild);
  }
  for(const query of [desktop,narrow,phone]) query.addEventListener('change',layout);
  layout();
}
