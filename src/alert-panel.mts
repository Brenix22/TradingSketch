import { touchWeb } from './input-focus.mts';
import { SOURCE_LABELS } from './localized-market.mts';
import { localizedMarkup as uiMarkup, translate as uiText, appLocale } from './i18n.ts';
import { preferences } from './preferences.ts';
import {conditionText,targetName} from './drawing-alert.ts';
import { instrumentBadge } from './chart-icons.mts';
import {  type Instrument, type SymbolName } from './model.ts';
import { conditions, frequencies, feedKey, type PriceAlert, type Snapshot, type Trigger, type Command } from './alerts.ts';
import { intervalLabel } from './chart-controls.mts';

export const symbolOf=(id:Instrument)=>id.split(':')[1] as SymbolName;
export const market=(id:Instrument)=>symbolOf(id)+' · '+SOURCE_LABELS[id.split(':')[0] as keyof typeof SOURCE_LABELS];
const format=new Intl.NumberFormat(appLocale,{maximumFractionDigits:16});
export const priceText=(value:number)=>format.format(value);
const date=(v?:number)=>v?new Date(v).toLocaleString('ru-RU'):'—';
const eventKey=(t:Trigger)=>[t.id,t.time,t.actual,t.direction].join(':');
const icons={
  clock:'<circle cx="12" cy="13" r="8" fill="currentColor"/><path d="M12 8v5H9" stroke="#192726"/><path d="M2 6l4-4m12 0 4 4"/>',
  pause:'<circle cx="12" cy="12" r="9"/><path d="M9 8v8m6-8v8"/>',
  resume:'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
  edit:'<path d="M7 3h10l5 9-5 9H7l-5-9z"/><circle cx="12" cy="12" r="3"/>',
  delete:'<path d="M3 6h18M9 6V3h6v3M5 6l2 15h10l2-15"/>',
  copy:'<rect x="3" y="7" width="13" height="14" rx="1"/><path d="M7 3h14v14"/>',
  search:'<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
  sort:'<path d="M6 3v18m-4-4 4 4 4-4M12 5h10M12 10h7m-7 5h4"/>',
  add:'<path d="M12 2v20M2 12h20"/>',
  more:'<circle cx="4" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="20" cy="12" r="1.5"/>'
};
export const alertIcon=(icon:keyof typeof icons)=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[icon]+'</svg>';
function coin(id:Instrument) {
  const node=document.createElement('i');
  node.className='alert-coin';
  node.dataset.symbol=symbolOf(id);
  node.innerHTML=instrumentBadge(symbolOf(id));
  return node;
}
function control(icon:keyof typeof icons,title:string,fn:()=>void) {
  const button=document.createElement('button');
  button.type='button';
  button.title=title;
  button.setAttribute('aria-label',title);
  button.dataset.action=icon;
  button.innerHTML=alertIcon(icon);
  button.onclick=fn;
  return button;
}

type Actions={
  edit:(a:PriceAlert,copy?:boolean)=>void;
  navigate:(market:Instrument,id:string,edit?:boolean)=>void;
  execute:(c:Command)=>Promise<boolean>;
  remove:(a:PriceAlert)=>void;
  create:()=>void;
};

export function mountAlertPanel(host:HTMLElement,actions:Actions) {
  const bell=document.querySelector<HTMLButtonElement>('#alerts-button')!;
  const tab=document.getElementById('alerts-tab')!;
  const panel=document.getElementById('alerts-panel')!;
  const switcher=document.createElement('div');
  switcher.id='alert-switch';
  switcher.innerHTML=uiMarkup('<button aria-pressed="true">Оповещения</button><button aria-pressed="false">Журнал <span class="alert-count"></span></button>');
  document.getElementById('sidebar-title')!.after(switcher);
  const [rules,history]=switcher.querySelectorAll('button');
  panel.innerHTML=uiMarkup(`
    <div class="alert-tools"></div>
    <input type="search" placeholder="Поиск оповещений" aria-label="Поиск оповещений" hidden>
    <div class="alert-filters" hidden>
      <select aria-label="Инструмент"><option value="">Все рынки</option></select>
      <select aria-label="Статус"><option value="">Все статусы</option><option value="active">Активные</option><option value="paused">На паузе</option><option value="triggered">Сработавшие</option><option value="expired">Истёкшие</option></select>
      <label><input id="alert-tray" type="checkbox"> При закрытии оставаться в трее</label>
      <small>После выхода оповещения отключены. Пропущенные сделки не воспроизводятся.</small>
    </div>
    <p role="status"></p><section id="alert-list"></section>`);
  const tools=panel.querySelector<HTMLElement>('.alert-tools')!;
  const search=panel.querySelector('input')!;
  const filters=panel.querySelector<HTMLElement>('.alert-filters')!;
  const [symbolFilter,statusFilter]=panel.querySelectorAll('select');
  const tray=panel.querySelector<HTMLInputElement>('#alert-tray')!;
  if(document.documentElement.hasAttribute('data-web')) tray.closest('label')!.remove();
  const banner=panel.querySelector('p')!;
  const list=document.getElementById('alert-list')!;
  const tooltip=document.createElement('div');
  tooltip.id='alert-tip'; tooltip.hidden=true;
  const stack=document.createElement('div');
  stack.id='alert-notices';
  stack.setAttribute('aria-live','polite');
  host.after(stack);
  document.body.append(tooltip);
  let snapshot:Snapshot|undefined;
  let journal=false, sorted=false, selected='';
  const seen=new Set<string>();
  try {
    const saved:unknown=JSON.parse(preferences.getItem('alert-seen')||'[]');
    if(Array.isArray(saved)) for(const key of saved.slice(-500)) if(typeof key==='string') seen.add(key);
  } catch { /* A damaged read receipt must not prevent monitoring. */ }
  function updateCount(){
    if (!snapshot) return;
    const unread=snapshot.log.filter(e=>!seen.has(eventKey(e))).length;
    for (const badge of document.querySelectorAll('.alert-count')) badge.textContent=unread?String(unread):'';
  }
  function markRead(events:Trigger[]){
    for (const event of events) seen.add(eventKey(event));
    while (seen.size>500) seen.delete(seen.values().next().value!);
    try { preferences.setItem('alert-seen',JSON.stringify([...seen])); } catch { /* Session only. */ }
    updateCount();
  }
  function changePage(log:boolean) {
    journal=log;
    rules.setAttribute('aria-pressed',String(!log));
    history.setAttribute('aria-pressed',String(log));
    statusFilter.hidden=log;
    list.scrollTop=0;
    render();
  }
  const hideTip=()=>{tooltip.hidden=true;};
  function showTip(row:HTMLElement,info:string) {
    tooltip.textContent=info;
    tooltip.hidden=false;
    const rect=row.getBoundingClientRect();
    tooltip.style.left=Math.max(2,rect.left-tooltip.offsetWidth-2)+'px';
    tooltip.style.top=Math.max(2,Math.min(innerHeight-tooltip.offsetHeight-2,rect.top-12))+'px';
  }
  function choose(id:string,instrument:Instrument) {
    selected=id;
    hideTip();
    markRead(snapshot?.log.filter(t=>t.id===id)??[]);
    for (const row of list.querySelectorAll<HTMLElement>('article')) row.classList.toggle('chosen',row.dataset.id===id);
    if (panel.closest('[aria-modal=true]')) document.getElementById('sidebar-close')!.click();
    actions.navigate(instrument,id);
  }
  function row(id:string,instrument:Instrument,title:string,status:string,info:string,live:boolean,buttons:HTMLElement[]) {
    const item=document.createElement('article');
    item.dataset.id=id;
    item.classList.toggle('chosen',id===selected);
    const main=document.createElement('button');
    main.className='alert-open';
    main.onclick=()=>choose(id,instrument);
    main.setAttribute('aria-label',info);
    const text=document.createElement('span');
    text.textContent=title;
    const details=document.createElement('small');
    const label=document.createElement('span');
    label.className=live?'active':'stopped';
    label.textContent=status;
    details.append(coin(instrument),symbolOf(instrument)+' · ',label);
    main.append(text,details);
    const actions=document.createElement('div');
    actions.className='alert-actions';
    actions.append(...buttons);
    item.append(main,actions);
    item.onpointerenter=()=>{
      showTip(item,info);
      const unread=snapshot?.log.filter(t=>t.id===id&&!seen.has(eventKey(t)));
      if (unread?.length) markRead(unread);
    };
    item.onpointerleave=hideTip;
    item.onpointerdown=hideTip;
    list.append(item);
  }
  function render(next?:Snapshot){
    if (next) snapshot=next;
    if (!snapshot) return;
    hideTip();
    tray.checked=snapshot.tray;
    banner.textContent=snapshot.warning||(!snapshot.native?uiText('Системные уведомления недоступны.'):'');
    if (journal&&!panel.hidden) markRead(snapshot.log);
    else updateCount();
    if (panel.hidden) return;
    const prev=symbolFilter.value;
    symbolFilter.length=1;
    for (const id of new Set([...snapshot.alerts,...snapshot.log].map(a=>a.instrument))) symbolFilter.add(new Option(market(id),id));
    symbolFilter.value=prev;
    if (symbolFilter.selectedIndex<0) symbolFilter.selectedIndex=0;
    const match=(a:Trigger|PriceAlert)=>(!symbolFilter.value||symbolFilter.value===a.instrument)&&
      [market(a.instrument),a.name,a.message,priceText(a.price),String(a.price)].join(' ').toLowerCase().includes(search.value.trim().toLowerCase());
    const previous=list.scrollTop;
    list.replaceChildren();
    const rows=journal?snapshot.log.filter(match):snapshot.alerts.filter(match).reverse();
    if (sorted) rows.sort((a,b)=>a.instrument.localeCompare(b.instrument));
    for (const a of rows) {
      const symbol=symbolOf(a.instrument);
      if ('actual' in a) {
        row(a.id,a.instrument,a.name||a.detail||symbol+' '+(a.direction==='up'?'↑':'↓')+' '+priceText(a.price),
          new Date(a.time).toLocaleTimeString('ru-RU'),market(a.instrument)+'\n'+date(a.time)+uiText(' · Цена ')+priceText(a.actual)+'\n'+[a.detail,a.message].filter(Boolean).join('\n'),true,[]);
        continue;
      }
      const filter=statusFilter.value;
      if (filter && !(filter==='triggered'?a.last:a.status===filter)) continue;
      const live=a.status==='active';
      const status=a.detached?uiText('Рисунок недоступен'):live&&a.entered?uiText('Вход · ожидание выхода'):live?uiText('Активно'):uiText('Остановлено — ')+({paused:uiText('пауза'),triggered:uiText('сработало'),expired:uiText('истёк срок'),active:''})[a.status];
      const title=symbol+' '+conditionText(a)+' '+(a.target?targetName(a.target):priceText(a.price));
      const info=[a.name,title,market(a.instrument)+' · '+status,frequencies[a.frequency]+' · '+intervalLabel(a.interval),
        live?snapshot.feeds[feedKey(a)]:'',uiText('Создано: ')+date(a.created),a.last?uiText('Сработало: ')+date(a.last):'',a.message].filter(Boolean).join('\n');
      const buttons=[control('edit',uiText('Изменить'),()=>actions.edit(a)),control('copy',uiText('Копия'),()=>actions.edit(a,true)),
        control('delete',uiText('Удалить'),()=>actions.remove(a))];
      if (a.status!=='expired'&&!a.detached) buttons.unshift(control(live?'pause':'resume',live?uiText('Пауза'):uiText('Включить'),
        ()=>void actions.execute({op:live?'pause':'resume',id:a.id})));
      row(a.id,a.instrument,a.name||title,status,info,live,buttons);
    }
    if (!list.children.length) {
      const empty=document.createElement('p');
      empty.textContent=journal?uiText('Срабатываний нет'):snapshot.alerts.length?uiText('Ничего не найдено'):uiText('Нажмите + или Alt+A на графике');
      list.append(empty);
    }
    list.scrollTop=previous;
  }
  const create=control('add',uiText('Создать оповещение · Alt+A'),actions.create);
  create.id='alert-new';
  const sort=control('sort',uiText('Сортировать по рынку'),()=>{
    sorted=!sorted;sort.setAttribute('aria-pressed',String(sorted));render();
  });
  tools.append(create,control('search',uiText('Поиск'),()=>{
    search.hidden=!search.hidden;
    if (search.hidden) {search.value='';render();} else if (!touchWeb()) search.focus();
  }),sort,control('more',uiText('Фильтры и настройки'),()=>{filters.hidden=!filters.hidden;}));
  for (const s of [symbolFilter,statusFilter,search]) s.oninput=()=>render();
  tray.onchange=async()=>{if (!await actions.execute({op:'tray',value:tray.checked})) tray.checked=!!snapshot?.tray;};
  rules.onclick=()=>changePage(false);
  history.onclick=()=>changePage(true);
  list.onscroll=hideTip;
  new MutationObserver(()=>{hideTip();render();}).observe(panel,{attributes:true,attributeFilter:['hidden']});
  bell.removeAttribute('aria-haspopup');
  bell.setAttribute('aria-controls',panel.id);
  bell.onclick=()=>tab.click();
  function notify(e:Trigger,a?:PriceAlert){
    const card=document.createElement('article');
    card.innerHTML=uiMarkup(`<aside>${alertIcon('clock')}</aside><strong>Оповещение для <b></b></strong>
      <button aria-label="Закрыть">×</button><p></p><button class="edit-alert">Изменить оповещение</button><time></time>`);
    card.querySelector('b')!.append(coin(e.instrument),symbolOf(e.instrument));
    const message=card.querySelector('p')!;
    message.textContent=symbolOf(e.instrument)+' '+(e.detail??conditions[a?.condition??'both'])+' '+priceText(e.price);
    if(e.message) message.append(document.createElement('br'),e.message);
    card.title=market(e.instrument)+' · '+(e.name||uiText('Цена'))+' · '+priceText(e.actual);
    card.querySelector('time')!.textContent=new Date(e.time).toLocaleTimeString('ru-RU');
    const dismiss=()=>{card.remove();markRead([e]);};
    card.querySelector('button')!.onclick=dismiss;
    card.querySelector<HTMLButtonElement>('.edit-alert')!.onclick=()=>{dismiss();actions.navigate(e.instrument,e.id,true);};
    stack.prepend(card);
    while(stack.childElementCount>3) stack.lastElementChild!.remove();
  }
  return {render,notify,warn:(text:string)=>{if(panel.hidden) tab.click();banner.textContent=text;}};
}
