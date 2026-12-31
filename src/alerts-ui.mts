import { openDialog, touchWeb } from './input-focus.mts';
import { appLanguage, localizedMarkup as uiMarkup, translate as uiText } from './i18n.ts';
import { preferences } from './preferences.ts';
import type { Chart } from 'klinecharts';
import { type Instrument, type Interval } from './model.ts';
import { listedIntervals } from './timeframes.ts';
import { intervalLabel } from './chart-controls.mts';
import {choices,drawingTarget,targetName,type Target} from './drawing-alert.ts';
import {isPositionKind,positionSpec} from './position.ts';
import type {Drawing} from './model.ts';
import { frequencies, type PriceAlert, type AlertAPI, type AlertInput, type Snapshot, type Command } from './alerts.ts';
import { alertAudio } from './alert-audio.mts';
import { alertLines } from './alert-lines.mts';

import { market, mountAlertPanel } from './alert-panel.mts';
const localTime=(v:number)=>new Date(v-new Date(v).getTimezoneOffset()*60000).toISOString().slice(0,16);
const number=(n:number)=>String(n).replace('.',',');
const glyphs:Record<AlertInput['condition'],string>={
  enter:'M3 10h18v4H3zM6 2l6 6m-5 0h5V3M6 22l6-6m-5 0h5v5',
  exit:'M3 10h18v4H3zM6 8l6-6m-5 0h5v5M6 16l6 6m-5 0h5v-5',
  inside:'M4 3h16v18H4zM12 6v12m-4-8 4-4 4 4m-8 4 4 4 4-4',
  outside:'M3 10h18v4H3zM12 2v8m-4-4 4-4 4 4m-4 8v8m-4-4 4 4 4-4',
  above:'M3 19h18M6 15 17 4m-7 0h7v7',below:'M3 5h18M6 9l11 11m-7 0h7v-7',
  up:'M2 12h20M5 20 19 4m-7 0h7v7', down:'M2 12h20M5 4l14 16m-7 0h7v-7',
  both:'M2 12h20M5 20 19 4m-7 0h7v7M5 13v7h7',
  position:'M3 4h18M3 12h18M3 20h18M8 4v16'
};
function conditionOption([key,label]:[string,string]){
  const option=new Option(label,key);
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
  icon.setAttribute('viewBox','0 0 24 24');
  icon.setAttribute('aria-hidden','true');
  const path=document.createElementNS(icon.namespaceURI,'path');
  path.setAttribute('d',glyphs[key as AlertInput['condition']]);
  icon.append(path);option.prepend(icon);
  return option;
}
export function mountAlerts(api:AlertAPI,chart:Chart,host:HTMLElement,active:()=>Instrument,period:()=>Interval,
  markets:()=>Instrument[],load:(updated:()=>void)=>Promise<void>,go:(market:Instrument)=>Promise<void>,remember:(id:Instrument)=>void) {

  const editor=document.createElement('dialog');
  editor.className='alerts-dialog';
  editor.id='alert-editor';
  editor.setAttribute('aria-labelledby','alert-title');
  editor.innerHTML=uiMarkup(`
    <header><h2 id="alert-title"></h2><button aria-label="Закрыть">×</button></header>
    <form id="alert-form">
    <div class="settings-scroll">
    <div class="scope"><select aria-label="Инструмент и рынок" id="alert-market" required></select>
    <select aria-label="Интервал" id="alert-interval"></select></div>
    <div class="alert-criteria">
      <label for="alert-condition">Условие</label><span class="alert-source">Цена</span>
      <select aria-label="Условие" id="alert-condition"></select>
      <div id="alert-object"></div><input id="alert-price" aria-label="Цена" inputmode="decimal" required autocomplete="off">
    </div>
    <small id="alert-hint"></small>
    <label class="alert-line">Срабатывание<select id="alert-frequency"></select></label>
    <label class="alert-line">Истечение срока<input type="datetime-local" id="alert-expiry"></label>
    <details><summary><span>Сообщение</span><span id="alert-summary"></span></summary>
    <label>Название<input id="alert-name" maxlength="80" placeholder="Например, поддержка"></label>
    <label>Сообщение<input id="alert-message" maxlength="400"></label></details>
    <details><summary><span>Уведомления</span><span id="alert-delivery"></span></summary>
    <label><input id="alert-desktop" type="checkbox"> Уведомление Windows</label>
    <label>Звук<select id="alert-sound"><option value="bell">Звон</option><option value="pulse">Импульс</option><option value="custom">Свой звук</option><option value="off">Без звука</option></select></label>
    <label>Громкость <output></output><input type="range" min="0" max="100" id="alert-volume"></label>
    <div class="sound-actions"><button type="button" id="alert-preview">▶ Прослушать</button><button type="button" id="alert-upload">Импорт звука</button><button type="button" id="alert-default">По умолчанию</button>
    <input type="file" hidden accept=".wav,.mp3,.ogg,.m4a" id="alert-file"></div>
    <small>Один общий файл для режима «Свой звук» · до 5 МБ и 30 секунд. Импорт заменяет его сразу для всех оповещений.</small></details>
    </div>
    <p role="alert"></p>
    <footer><button type="button" id="alert-cancel">Отмена</button><button type="submit">Создать</button></footer></form>`);
  document.body.append(editor);
  const el=<T extends HTMLElement=HTMLInputElement>(key:string)=>document.getElementById('alert-'+key) as T;
  const select=(key:string)=>el<HTMLSelectElement>(key);
  const web=document.documentElement.hasAttribute('data-web');
  const deliveryName=web?(appLanguage==='ru'?'Браузер':'Browser'):'Windows';
  if(web){
    const desktop=el('desktop');
    desktop.closest('label')!.replaceChildren(desktop,appLanguage==='ru'?' Уведомление браузера':' Browser notification');
    desktop.disabled=!globalThis.Notification || Notification.permission==='denied';
    el('upload').hidden=true;
    select('sound').options[2].hidden=true;
  }
  let snapshot:Snapshot={alerts:[],log:[],feeds:{},native:true,tray:false,custom:'',warning:''};
  let editing:string|undefined;
  let attached:Target|undefined;
  const mirrors=new Set<()=>void>();
  const error=editor.querySelector('p')!;
  const warn=(msg:string)=>{
    if (editor.open) error.textContent=msg;
    else panel.warn(msg);
  };
  const remove=(a:PriceAlert)=>{
    if (window.confirm(uiText('Удалить оповещение «')+(a.name||market(a.instrument))+'»?')) void execute({op:'delete',id:a.id});
  };
  const panel=mountAlertPanel(host,{
    create:()=>open(chart.getDataList().at(-1)?.close??0),
    edit:(a,copy)=>open(a.price,a,copy),navigate,execute,remove
  });
  const audio=alertAudio(api,warn);
  const lines=alertLines(chart,host,a=>open(a.price,a),async(a,price)=>{
    const current=snapshot.alerts.find(x=>x.id===a.id);
    if (current?.status==='active') await execute({op:'save',id:a.id,input:{...current,price}});
    redraw();
  },remove);
  const visible=(id:Instrument)=>snapshot.alerts.filter(a=>a.instrument===id&&a.status==='active'&&!a.target);
  const redraw=()=>{
    lines.render(visible(active()));
    for(const refresh of mirrors)refresh();
  };
  function mirror(chart:Chart,element:HTMLElement,id:Instrument){
    const view=alertLines(chart,element,()=>{},async()=>{},()=>{},true);
    const refresh=()=>view.render(visible(id));
    mirrors.add(refresh);refresh();
    return ()=>{mirrors.delete(refresh);view.dispose();};
  }
  async function navigate(instrument:Instrument,id:string,edit=false) {
    if (editor.open) editor.close();
    try {await go(instrument);} catch(e) {warn(String(e));return;}
    redraw();
    lines.select(id);
    const a=snapshot.alerts.find(x=>x.id===id);
    if (edit && a) open(a.price,a);
  }
  async function execute(c:Command) {
    try {
      snapshot=await api.run(c);
      if(['save','resume','pause','delete'].includes(c.op))window.dispatchEvent(new Event('ts-rule-change'));
      panel.render(snapshot);
      redraw();
      return true;
    } catch(e){warn(String(e).split('Error: ').at(-1)!);return false;}
  }

  for (const [k,v] of Object.entries(frequencies)) select('frequency').add(new Option(v,k));
  function hint() {
    const mode=select('frequency').value;
    select('interval').disabled=!['bar','close'].includes(mode);
    select('interval').title=select('interval').disabled?uiText('Интервал графика'):uiText('Интервал для проверки');
    const label=select('condition').selectedOptions[0]?.text??'';
    const note=el('message').value||el('name').value||[select('market').value.split(':')[1],label,attached?attached.name:el('price').value].filter(Boolean).join(' ');
    el('summary').textContent=note;el('summary').title=note;
    el('delivery').textContent=[uiText('Приложение'),el('desktop').checked?deliveryName:'',sound()!=='off'?uiText('Звук'):''].filter(Boolean).join(', ');
    select('condition').title=label;
    el('hint').textContent=/^(demo|import):/.test(select('market').value)?uiText('Статичные данные. Для срабатываний выберите биржевой рынок.'):
      attached?.kind&&isPositionKind(attached.kind)?uiText('Один сигнал на входе, затем один на стопе или цели.'):
      mode==='close'?uiText('Сравниваются закрытия соседних свечей выбранного интервала.'):uiText('Проверка с первой полученной сделки. Касание уровня учитывается.');
  }
  function fillMarket(id:string) {
    const s=select('market');
    s.replaceChildren();
    for (const m of new Set([id as Instrument,...markets()])) s.add(new Option(market(m),m));
    s.value=id;hint();
  }
  const sound=()=>select('sound').value as AlertInput['sound'];
  const volume=()=>Number(el('volume').value);
  function soundUI() {
    select('sound').options[2].text=snapshot.custom||uiText('Свой звук · импортируйте');
    select('sound').options[2].disabled=!snapshot.custom;
    editor.querySelector('output')!.textContent=volume()+'%';
  }
  function open(price:number,a?:PriceAlert,copy=false,target=a?.target) {
    attached=target;
    const position=!!target&&isPositionKind(target.kind);
    editor.querySelectorAll('details').forEach(d=>d.open=false);
    select('market').disabled=!!target;
    select('frequency').disabled=position;
    const face=document.createElement('button');
    face.type='button';
    face.append(document.createElement('selectedcontent'));
    select('condition').replaceChildren(face,...Object.entries(choices(target?.kind)).map(conditionOption));
    el('price').hidden=el('price').disabled=!!target;
    el('object').hidden=!target;
    el('object').textContent=target?targetName(target):'';
    el('object').title=el('object').textContent;
    save.textContent=a&&!copy?uiText('Сохранить'):uiText('Создать');
    editing=copy?undefined:a?.id;
    error.textContent='';
    el('title').textContent=editing?uiText('Настроить оповещение'):uiText('Создать оповещение для');
    el('price').value=price>0?number(price):'';
    if(a)select('condition').value=a.condition;
    select('frequency').value=a?.frequency??(target&&!position?'bar':'once');
    const activeInterval=a?.interval??period();
    select('interval').replaceChildren(...listedIntervals(activeInterval).map(k=>new Option(intervalLabel(k),k)));
    select('interval').value=activeInterval;
    el('name').value=a?.name??'';
    el('message').value=a?.message??'';
    el('expiry').value=a?.expires && a.expires>Date.now()?localTime(a.expires):'';
    el('desktop').checked=a?.desktop??!el('desktop').disabled;
    select('sound').value=a?.sound??preferences.getItem('alert-sound')??'bell';
    if (!sound()||(sound()==='custom'&&!snapshot.custom)) select('sound').value='bell';
    el('volume').value=String(a?.volume??preferences.getItem('alert-volume')??65);
    soundUI();
    fillMarket(a?.instrument??active());
    editor.style.inset=editor.style.margin='';
    openDialog(editor);
    if(target){
      if (!touchWeb()) select('condition').focus();
      return;
    }
    if (!touchWeb()) el('price').select();
    void load(()=>{if (editor.open) fillMarket(select('market').value);});
  }
  editor.querySelector('form')!.addEventListener('input',hint);
  select('market').onchange=select('frequency').onchange=hint;
  el('volume').oninput=soundUI;
  editor.querySelector('header button')!.addEventListener('click',()=>editor.close());
  el('cancel').onclick=()=>editor.close();
  el('preview').onclick=()=>void audio.play(sound(),volume());
  el('default').onclick=()=>{select('sound').value='bell';el('volume').value='65';soundUI();hint();};
  el('upload').onclick=()=>el('file').click();
  el('file').onchange=async()=>{
    const file=el('file').files?.[0];
    el('file').value='';
    if (!file) return;
    try {
      snapshot=await audio.importFile(file);
      select('sound').value='custom';
      soundUI();hint();error.textContent='';
    } catch(e) {warn(uiText('Не удалось импортировать звук. ')+(e instanceof Error?e.message:''));}
  };
  const save=editor.querySelector<HTMLButtonElement>('button[type=submit]')!;
  editor.querySelector('form')!.onsubmit=async e=>{
    e.preventDefault();
    if (save.disabled) return;
    save.disabled=true;
    const input:AlertInput={...(attached?{target:attached}:{}),instrument:select('market').value as Instrument,price:Number(el('price').value.replace(',','.')),
      condition:select('condition').value as AlertInput['condition'],frequency:select('frequency').value as AlertInput['frequency'],
      interval:select('interval').value as Interval,name:el('name').value,message:el('message').value,
      expires:el('expiry').value?new Date(el('expiry').value).getTime():null,
      desktop:el('desktop').checked,sound:sound(),volume:volume()};
    if (await execute({op:'save',id:editing,input})) {
      editor.close();
      remember(input.instrument);
      preferences.setItem('alert-sound',input.sound);
      preferences.setItem('alert-volume',String(input.volume));
    }
    save.disabled=false;
  };
  api.listen(e=>{
    if (e.op==='sync') void execute({op:'list'});
    if (e.op==='focus') navigate(e.instrument,e.id,true);
    if (e.op==='trigger') {
      window.dispatchEvent(new Event('ts-rule-change'));
      const t=e.event;
      void audio.play(e.sound,e.volume);
      panel.notify(t,snapshot.alerts.find(a=>a.id===t.id));
    }
  });
  void execute({op:'list'});
  function onDrawing(d:Drawing){
    try{
      const target=drawingTarget(d,isPositionKind(d.kind)?positionSpec(active()):undefined);
      open(d.anchors[0].value,undefined,false,target);
    }catch(e){warn((e as Error).message);}
  }
  return {create:(p:number)=>open(p),redraw,onDrawing,mirror};
}
