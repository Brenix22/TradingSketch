import { translate as uiText } from './i18n.ts';
import { cells, layouts, syncLabels, type Layout, type Links, type SyncKey } from './layouts.ts';

const notes:Record<SyncKey,string> = {
  instrument:uiText('Выбирать одну биржу и инструмент на всех графиках'),
  interval:uiText('Менять таймфрейм одновременно на всех графиках'),
  crosshair:uiText('Отмечать ту же свечу по времени на остальных графиках'),
  time:uiText('При перемещении графика выравнивать время, сохраняя собственный масштаб'),
  range:uiText('Показывать одинаковый промежуток времени при прокрутке и масштабировании')
};

function icon(mode:Layout) {
  const box = cells(mode);
  const number = box.length > 4 && (box.length >= 10 || mode.includes('11111'));
  const shapes = box.map(({x,y,w,h})=>
    `<rect x="${2+x*20}" y="${3+y*18}" width="${w*20}" height="${h*18}"/>`).join('');
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.1" aria-hidden="true">${shapes}
    ${number ? '<rect x="5" y="6" width="14" height="12" stroke="none" fill="var(--icon-bg)"/><text x="12" y="16" stroke="none" fill="currentColor" font-size="11" text-anchor="middle">'+box.length+'</text>' : ''}</svg>`;
}

export function mountLayoutMenu(choose:(mode:Layout)=>void, toggle:(key:SyncKey)=>void) {
  const button = document.getElementById('layout-button')!;
  const menu = document.getElementById('layout-menu')!;
  const choices = new Map<Layout, HTMLButtonElement>();
  const switches = new Map<SyncKey, HTMLInputElement>();
  const groups = new Map<number,HTMLElement>();
  for (const mode of layouts) {
    const count = cells(mode).length;
    let group = groups.get(count);
    if (!group) {
      group = document.createElement('div');
      group.className = 'layout-row';
      group.innerHTML = '<span>'+count+'</span>';
      menu.append(group);
      groups.set(count,group);
    }
    const option = document.createElement('button');
    option.type='button';
    option.dataset.layout=mode;
    option.title=mode==='c1'?uiText('Один график'):mode==='c11'?uiText('Два графика рядом'):mode==='r11'?uiText('Два графика друг над другом'):
      uiText('Графиков: ')+count+' · '+(mode[0]==='c'?uiText('столбцы'):uiText('строки'))+' '+mode.slice(1).split('').join(' + ');
    option.setAttribute('aria-label',option.title);
    option.innerHTML = icon(mode);
    option.onclick = () => { menu.hidePopover(); choose(mode); };
    group.append(option);
    choices.set(mode,option);
  }
  const heading = document.createElement('div');
  heading.textContent=uiText('Синхронизировать на всех графиках');
  heading.className='layout-caption';
  menu.append(heading);
  for (const key of Object.keys(syncLabels) as SyncKey[]) {
    const label = document.createElement('label');
    label.title=notes[key];
    label.innerHTML=syncLabels[key]+'<span aria-hidden="true">i</span>';
    const input=document.createElement('input');
    input.type='checkbox';
    input.setAttribute('role','switch');
    input.dataset.link=key;
    input.onchange=()=>toggle(key);
    label.append(input);
    switches.set(key,input);
    menu.append(label);
  }
  function position() {
    const rect=button.getBoundingClientRect();
    menu.style.top=rect.bottom+3+'px';
    menu.style.left=Math.max(2,Math.min(rect.left,window.innerWidth-260))+'px';
  }
  menu.addEventListener('beforetoggle',position);
  window.addEventListener('resize',position);
  return (mode:Layout, links:Links) => {
    button.innerHTML=icon(mode);
    for (const [id,option] of choices) option.setAttribute('aria-pressed',String(mode===id));
    for (const [key,input] of switches) input.checked=links[key];
  };
}
