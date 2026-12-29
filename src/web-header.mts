import {appLanguage} from './i18n.ts';
import {createProfileMenu} from './web-login.mts';

export function mountWebHeader(compact:()=>void) {
  const byId=(id:string)=>document.getElementById(id)!;
  const header=document.querySelector<HTMLElement>('.app-header')!;
  const menu=byId('header-menu'),more=byId('header-more');
  const workspace=byId('workspaces-button'), label=workspace.querySelector('span')!;
  const history=header.querySelector('.chart-history-actions')!;
  const bar=history.parentElement!;
  const intervals=bar.querySelector('.interval-controls')!;
  const touch=matchMedia('(pointer:coarse)');
  const viewport=window.visualViewport;
  if (viewport) {
    const fitDialogs=()=>{
      const style=document.documentElement.style;
      if (viewport.scale===1 && viewport.height<window.innerHeight-60) {
        style.setProperty('--usable-height',viewport.height+'px');
      } else style.removeProperty('--usable-height');
    };
    viewport.addEventListener('resize',fitDialogs);
    fitDialogs();
  }
  const options=header.querySelector('.chart-options')!;
  const snapshot=byId('snapshot');
  const ru=appLanguage==='ru';
  const {guest,profile}=createProfileMenu(()=>screen.click());
  profile.addEventListener('beforetoggle',()=>{
    profile.style.setProperty('--profile-top',Math.round(guest.getBoundingClientRect().bottom+4)+'px');
  });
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
  const phone=matchMedia('(max-width: 599px)');
  menu.addEventListener('beforetoggle',()=>{
    menu.style.setProperty('--web-menu-top',Math.round(header.getBoundingClientRect().bottom+3)+'px');
  });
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
      if(touch.matches) intervals.after(history);
      more.textContent='•••';
      header.prepend(guest,profile);
      const account=byId('workspace-account');
      if(account) move(account,profile,profile.querySelector('.account-logout')?.previousElementSibling ?? null);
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
    if(touch.matches) intervals.after(history);
    else if(narrow.matches) {
      move(history,menu,menu.firstElementChild);
    }
    const account=byId('workspace-account');
    header.prepend(guest,profile);
    if(account) move(account,profile,profile.querySelector('.account-logout')?.previousElementSibling ?? null);
    move(header.querySelector('.quote')!,menu,menu.firstElementChild);
  }
  for(const query of [desktop,narrow,phone,touch]) query.addEventListener('change',layout);
  layout();
}
