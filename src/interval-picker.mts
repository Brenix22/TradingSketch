import { openDialog, touchWeb } from './input-focus.mts';
import { localizedMarkup as uiMarkup, translate as uiText } from './i18n.ts';
import { preferences } from './preferences.ts';
import { INTERVAL_LIMITS, INTERVALS, type Interval } from './model.ts';
import { customInterval, DEFAULT_FAVORITES, DEFAULT_GRID, findIntervals, intervalLabel, intervalTitle, savedIntervals, sortedIntervals } from './timeframes.ts';

export function mountIntervalPicker(select:(value:Interval)=>void) {
  const toolbar = document.getElementById('intervals')!;
  const trigger = document.getElementById('interval-picker-button')!;
  const dialog = document.createElement('dialog');
  dialog.id = 'interval-picker';
  dialog.setAttribute('aria-labelledby','interval-title');
  dialog.innerHTML = uiMarkup(`
    <div class="tf-title"><strong id="interval-title"></strong>
      <button type="button" class="tf-edit" title="Настроить список" aria-label="Настроить список" aria-pressed="false">
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor"><path d="M3 13 14 2l4 4L7 17l-5 1zM11 5l4 4"/></svg>
      </button></div>
    <div class="tf-input"><input aria-label="Найти или добавить интервал" placeholder="Интервал: 7, 90м, 2ч 15м, 3д" autocomplete="off" spellcheck="false">
      <button type="button" title="Очистить" aria-label="Очистить">×</button></div>
    <div class="tf-options"></div>
    <details class="tf-custom">
      <summary>Свой интервал</summary>
      <form novalidate>
        <input aria-label="Количество" type="number" min="1" step="1" value="90" required>
        <select aria-label="Единица времени">
          <option value="m">Минуты</option><option value="h">Часы</option>
          <option value="d">Дни</option><option value="w">Недели</option><option value="M">Месяцы</option>
        </select>
        <button type="submit">Добавить</button>
      </form>
      <div role="status"></div>
    </details>`);
  document.body.append(dialog);
  trigger.setAttribute('aria-controls',dialog.id);
  const title=dialog.querySelector('strong')!;
  const edit=dialog.querySelector<HTMLButtonElement>('.tf-edit')!;
  const input=dialog.querySelector('input')!;
  const clear=dialog.querySelector<HTMLButtonElement>('.tf-input button')!;
  const options=dialog.querySelector<HTMLElement>('.tf-options')!;
  const custom=dialog.querySelector('details')!;
  const amount=custom.querySelector('input')!;
  const unit=custom.querySelector('select')!;
  const feedback=custom.querySelector<HTMLElement>('[role=status]')!;
  function preview() {
    const u=unit.value as keyof typeof INTERVAL_LIMITS;
    amount.max=String(INTERVAL_LIMITS[u]);
    const key=customInterval(amount.valueAsNumber,u);
    amount.setAttribute('aria-invalid',String(!key));
    feedback.textContent=key ? intervalTitle(key)+(grid.has(key)?uiText(' · уже в списке'):uiText(' · добавится в список'))
      : uiText('Введите целое число от 1 до ')+amount.max;
    return key;
  }
  custom.ontoggle=()=>{
    if(custom.open) { preview(); if (!touchWeb()) amount.focus(); if (!touchWeb()) amount.select(); }
  };
  amount.oninput=unit.onchange=preview;
  custom.querySelector('form')!.onsubmit=e=>{
    e.preventDefault();
    const key=preview();
    if (!key) { if (!touchWeb()) amount.focus(); return; }
    choose(key);
  };
  const favorites = new Set(savedIntervals(preferences.getItem('interval-favorites'),DEFAULT_FAVORITES));
  const grid = new Set(savedIntervals(preferences.getItem('interval-grid'),DEFAULT_GRID));
  let current:Interval;
  let editing=false;
  let active=0;
  let matches:Interval[]=[];
  let anchored=false;
  function save() {
    preferences.setItem('interval-favorites',JSON.stringify([...favorites]));
    preferences.setItem('interval-grid',JSON.stringify([...grid]));
  }
  function update(value:Interval) {
    current=value;
    trigger.dataset.interval=intervalLabel(value);
    const quick=sortedIntervals(favorites);
    if(!favorites.has(value)) quick.push(value);
    toolbar.replaceChildren();
    for(const k of quick) {
      const btn=document.createElement('button');
      btn.type='button';
      btn.dataset.interval=k;
      btn.textContent=intervalLabel(k).replace(/^1([ДНМ])$/,'$1');
      btn.title=intervalTitle(k);
      btn.setAttribute('aria-pressed',String(k===value));
      btn.onclick=()=>select(k);
      toolbar.append(btn);
    }
    const selected=toolbar.querySelector<HTMLButtonElement>('[aria-pressed=true]')!;
    if (toolbar.scrollWidth>toolbar.clientWidth) selected.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function choose(k:Interval) {
    if(editing) {
      if(grid.has(k)) {grid.delete(k); favorites.delete(k);}
      else grid.add(k);
      save();
      update(current);
      render();
      return;
    }
    if(!grid.has(k)) {grid.add(k); save();}
    dialog.close();
    select(k);
  }
  function cell(k:Interval,row=false) {
    const wrap=document.createElement('div');
    wrap.className=row?'tf-row':'tf-cell';
    const button=document.createElement('button');
    button.type='button';
    button.dataset.interval=k;
    button.textContent=row?intervalTitle(k):intervalLabel(k);
    button.title=intervalTitle(k);
    button.setAttribute('aria-pressed',String(editing?grid.has(k):current===k));
    button.onclick=()=>choose(k);
    wrap.append(button);
    if(!editing) {
      const star=document.createElement('button');
      star.type='button';
      star.className='tf-star';
      star.dataset.pin=k;
      star.innerHTML='<svg viewBox="0 0 20 20" width="18" height="18" stroke-linejoin="round"><path d="m10 1 2.8 5.8 6.3.9-4.6 4.5 1.1 6.3L10 15.6l-5.6 2.9 1.1-6.3L.9 7.7l6.3-.9Z"/></svg>';
      function sync() {
        star.setAttribute('aria-pressed',String(favorites.has(k)));
        star.title=(favorites.has(k)?uiText('Удалить из избранного'):uiText('Добавить в избранное'))+' · '+intervalTitle(k);
        star.setAttribute('aria-label',star.title);
      }
      star.onclick=()=>{
        if(favorites.has(k)) favorites.delete(k);
        else {favorites.add(k); grid.add(k);}
        save();
        sync();
        update(current);
      };
      sync();
      wrap.append(star);
    }
    return wrap;
  }
  function mark() {
    const rows=options.querySelectorAll<HTMLElement>('.tf-row');
    rows.forEach((row,i)=>row.classList.toggle('highlight',active===i));
    rows[active]?.scrollIntoView({block:'nearest'});
  }
  function render() {
    active=0;
    const query=input.value.trim();
    clear.hidden=!input.value;
    edit.hidden=!anchored;
    edit.setAttribute('aria-pressed',String(editing));
    title.textContent=editing?uiText('Выберите видимые интервалы'):anchored?uiText('Интервал графика'):uiText('Изменить интервал');
    matches=findIntervals(query);
    options.replaceChildren();
    options.scrollTop=0;
    if(query) {
      for(const k of matches) options.append(cell(k,true));
      if(!matches.length) {
        const empty=document.createElement('p');
        empty.textContent=uiText('Такой интервал недоступен. Попробуйте 90м, 2ч 15м или 3д.');
        options.append(empty);
      }
      mark();
      return;
    }
    const list=sortedIntervals(editing?[...INTERVALS,...grid]:grid);
    for(const [name,pattern] of [[uiText('Минуты'),/m$/],[uiText('Часы'),/h$/],[uiText('Дни, недели и месяцы'),/[dwM]$/]] as const) {
      const items=list.filter(k=>pattern.test(k));
      if(!items.length) continue;
      const label=document.createElement('div');
      label.className='tf-group';
      label.textContent=name;
      const cells=document.createElement('div');
      cells.className='tf-grid';
      for(const k of items) cells.append(cell(k));
      options.append(label,cells);
    }
    if(!options.childElementCount) options.textContent=uiText('Добавьте интервал через поиск или настройте список.');
  }
  function position() {
    dialog.classList.toggle('anchored',anchored);
    if(!anchored) return;
    const rect=trigger.getBoundingClientRect();
    dialog.style.setProperty('--tf-left',Math.max(6,Math.min(innerWidth-dialog.offsetWidth-6,rect.left))+'px');
    dialog.style.setProperty('--tf-top',rect.bottom+5+'px');
  }
  function open(initial='',fromButton=false) {
    if(dialog.open) return;
    anchored=fromButton;
    editing=false;
    custom.hidden=!anchored;
    custom.open=false;
    input.value=initial;
    openDialog(dialog);
    position();
    render();
    trigger.setAttribute('aria-expanded','true');
    if (!touchWeb()) input.focus();
    input.setSelectionRange(initial.length,initial.length);
  }
  window.addEventListener('resize',()=>{if(dialog.open)position();});
  trigger.onclick=()=>open('',true);
  dialog.onclose=()=>trigger.setAttribute('aria-expanded','false');
  dialog.onpointerdown=e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) dialog.close();
  };
  edit.onclick=()=>{editing=!editing;custom.open=false;custom.hidden=editing;input.value='';render();if (!touchWeb()) input.focus();};
  clear.onclick=()=>{input.value='';render();if (!touchWeb()) input.focus();};
  input.oninput=render;
  input.onkeydown=e=>{
    if(e.isComposing || !matches.length) return;
    if(e.key==='Enter') {e.preventDefault();choose(matches[active]);}
    if(e.key==='ArrowDown'||e.key==='ArrowUp') {
      e.preventDefault();
      active=(active+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length;
      mark();
    }
  };
  return {open,update};
}
