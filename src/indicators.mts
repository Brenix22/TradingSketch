import { openDialog, touchWeb } from './input-focus.mts';
import { translate as uiText, localizedMarkup as uiMarkup, appLocale } from './i18n.ts';
import { preferences } from './preferences.ts';
import { builtinStudies } from './builtin-studies.ts';
import { appLanguage as studyLanguage } from './i18n.ts';
import {rsiOptions,type RsiOptions} from './rsi.ts';
import {rsiRenderer} from './rsi-draw.mts';
import {mapperOptions,type MapperOptions,type MapperRow} from './structure-mapper.ts';
import {mapperRenderer} from './mapper-draw.mts';
import {fitsInside} from './model.ts';
import {intervalLabel} from './timeframes.ts';
import {fitPanes,mountPaneControls} from './pane-controls.mts';
import {inspectIndicator} from './indicator-settings.mts';
import {mountIndicatorMenu} from './indicator-menu.mts';
import {normalizeView,shown,type IndicatorView} from './indicator-view.ts';
import type {Interval} from './model.ts';
import {studyRenderer} from './study-draw.mts';
import {compileStudy,sources,type Settings} from './study.ts';
import {mountStudyEditor, library, erase, type StudyData} from './study-editor.mts';
import type { Chart } from 'klinecharts';
import { setSwatch, swatchColor } from './drawing-palette.mts';

const catalog = {
  CUSTOM: {label:uiText('Свой индикатор'),color:'#2962ff',length:0,pane:'separate'},
  MA: { label: uiText('Простая скользящая средняя'), color: '#efbc84', length: 20, pane: 'candle_pane' },
  EMA: { label: uiText('Экспоненциальная скользящая средняя'), color: '#9ec0ec', length: 20, pane: 'candle_pane' },
  RSI: { label: uiText('Индекс относительной силы'), color: '#7e57c2', length: 14, pane: 'separate' },
  MAPPER: {label:'Structure Mapper (SANCHO_DT)',color:'#1b5e20',length:5,pane:'candle_pane'},
  VOL: { label: uiText('Объём'), color: '#92d2cc', length: 0, pane: 'volume' }
};
type Kind = keyof typeof catalog;
export type Indicator = { id: string; kind: Kind; mapper?:MapperOptions; rsi?:RsiOptions; view?:IndicatorView; study?:StudyData; length: number; color: string; downColor?: string; hidden?: boolean };
const preference = 'chart-indicators';
const quickId = 'quick-ma';

const defaultVolume: Indicator = { id: 'volume-bars', kind: 'VOL', length: 0, color: catalog.VOL.color };
const volumeDown = '#f7a9a7';
const validColor = (value: unknown): value is string => typeof value === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(value);
const cache=new WeakMap<StudyData,ReturnType<typeof compileStudy>>();
function program(study:StudyData){
  let result=cache.get(study);
  if(!result){
    result=compileStudy(study.source,study.settings,study.palette);
    cache.set(study,result);
  }
  return result;
}
function paneFor(item:Indicator){
  if(item.view?.pane==='chart')return 'candle_pane';
  if(item.view?.pane==='own')return 'pane-'+item.id;
  if(item.study)return program(item.study).overlay?'candle_pane':'pane-'+item.id;
  if(item.kind==='VOL')return item.id==='volume-bars'?'volume':'pane-'+item.id;
  return catalog[item.kind].pane==='separate'?'pane-'+item.id:catalog[item.kind].pane;
}
function labelOf(item:Indicator){
  if(item.kind==='MAPPER')return catalog.MAPPER.label;
  return item.study?program(item.study).title:displayName(item.kind)+(item.kind==='VOL'?'':' '+item.length);
}
export function separatePanes(items:Indicator[]){
  return items.map(item=>({item,id:paneFor(item)})).filter(p=>p.id!=='candle_pane');
}
export function fitIndicators(chart:Chart,items:Indicator[],height:number){
  fitPanes(chart,separatePanes(items),height);
}
const displayName = (kind: Kind) => kind === 'MAPPER'?catalog.MAPPER.label:kind === 'VOL' ? uiText('Объём') : kind === 'MA' ? 'SMA' : kind;

function isKind(value: unknown): value is Kind {
  return typeof value === 'string' && Object.hasOwn(catalog, value);
}

function validLength(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 500;
}

export function normalizeIndicators(raw: unknown, legacyMa = false): Indicator[] {
  if (!Array.isArray(raw)) {
    return legacyMa ? [defaultVolume, { id: quickId, kind: 'MA', length: 20, color: catalog.MA.color }] : [defaultVolume];
  }
  const result = new Map<string, Indicator>();
  for (const value of raw) {
    if (!value || typeof value !== 'object') continue;
    const { id, kind, color: savedColor, length: savedLength, downColor, hidden } = value as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[\w-]{1,60}$/.test(id) || !isKind(kind)) continue;
    if (id === quickId && kind !== 'MA') continue;
    const view=normalizeView(value.view);
    if(kind==='MAPPER'){
      const mapper=mapperOptions(value.mapper);
      const length=savedLength===3?3:catalog.MAPPER.length;
      result.set(id,{id,kind,length,mapper,color:mapper.colors[0],...(view?{view}:{}),...(hidden===true?{hidden}:{} )});
      continue;
    }
    if(kind==='CUSTOM'){
      const study=value.study as StudyData;
      if(typeof study?.source!=='string'||(study.palette!==undefined&&(!Array.isArray(study.palette)||!study.palette.every(validColor))))continue;
      try{
        const color=program(study).plots[0]?.color??catalog.CUSTOM.color;
        result.set(id,{id,kind,length:0,color,study,...(view?{view}:{}),...(hidden===true?{hidden}:{} )});
      }catch{/* Skip a damaged formula independently of other chart studies. */}
      continue;
    }
    const color = validColor(savedColor) ? savedColor : catalog[kind].color;
    const length = kind === 'VOL' ? 0 : typeof savedLength === 'number' && validLength(savedLength) ? savedLength : catalog[kind].length;
    result.set(id, { id, kind, length, ...(view?{view}:{}), color: kind === 'VOL' && color === '#74b5a0' ? catalog.VOL.color : color,
      ...(kind==='RSI'?{rsi:rsiOptions(value.rsi)}:{}),
      ...(kind === 'VOL' && validColor(downColor) ? { downColor } : {}),
      ...(hidden === true ? { hidden } : {}) });

  }
  return [...result.values()];
}

function readIndicators(): Indicator[] {
  let raw: unknown;
  try { raw = JSON.parse(preferences.getItem(preference) ?? 'null'); }
  catch { /* Keep the legacy defaults if the file is unreadable. */ }
  return normalizeIndicators(raw, preferences.getItem('show-ma-20') === 'true');
}

function argumentsOf(item:Indicator){
  if(item.kind==='MAPPER')return item.view?.args?String(item.length):'';
  if(item.view?.args===false)return '';
  if(item.kind==='RSI')return [item.length,item.rsi?.source??'close',item.rsi?.interval?intervalLabel(item.rsi.interval):''].join(' ').trim();
  if(!item.study)return item.length?String(item.length):'';
  return program(item.study).params.filter(p=>p.kind!=='bool'&&p.kind!=='color').map(p=>p.value).join(' ');
}
export function indicatorConfig(item:Indicator,interval?:Interval) {
  const { id, kind, length, color } = item;
  const paneId = paneFor(item);
  const shared={visible:shown(item,interval),zLevel:item.view?.layer??0,
    ...(item.view?.digits!==undefined?{precision:item.view.digits}:{}),
    ...(paneId==='candle_pane'&&(item.view?.side==='left'||kind==='VOL'||kind==='RSI')?{yAxisId:'study-'+id}:{})};
  if(kind==='RSI')return {id,name:'RSI',shortName:'RSI',paneId,...shared,...rsiRenderer(item,interval??'1m')};
  if(kind==='MAPPER')return {id,name:'CUSTOM',shortName:catalog.MAPPER.label,paneId,...shared,
    ...mapperRenderer(length,item.mapper,paneId!=='candle_pane'||!!shared.yAxisId,interval??'1m')};
  if(item.study){
    const calc=program(item.study);
    return {id,name:'CUSTOM',paneId,shortName:calc.title,...shared,
      ...studyRenderer(calc,item.view),shouldUpdate:()=>true,
      figures:calc.plots.map((p,i)=>({key:'v'+i,title:p.name+' ',type:p.style==='plot.style_circles'?'circle':
        ['plot.style_columns','plot.style_histogram'].includes(p.style)?'bar':'line',
        baseValue:['plot.style_columns','plot.style_histogram'].includes(p.style)?0:undefined,
        styles:({data}:{data:{current:unknown}})=>{
          const shade=(data.current as Record<string,number>|undefined)?.['shade'+i];
          const color=shade===undefined?p.color:calc.shades[shade]??p.color;
          return {color,size:item.view?.widths?.[i]??p.width,borderColor:color};
        }})).filter((_,i)=>!item.view?.muted?.includes(i))};
  }
  return {
    id, name: kind, paneId, shortName: displayName(kind), ...shared,visible:shared.visible&&!item.view?.muted?.includes(0),
    calcParams: kind === 'VOL' ? [] : [length],
    styles: kind === 'VOL'
      ? { bars: [{ upColor: color, downColor: item.downColor ?? volumeDown, noChangeColor: color.slice(0, 7) + '80' }] }
      : { lines: [{ color, size:item.view?.widths?.[0]??1.6 }] }
  };
}

export function alignIndicatorAxis(chart:Chart,item:Indicator,reverse:boolean){
  const paneId=paneFor(item);
  const axis=indicatorConfig(item).yAxisId;
  if(paneId==='candle_pane'&&!axis)return;
  chart.overrideYAxis({paneId,...(axis?{id:axis}:{}),position:item.view?.side??'right',reverse,scrollZoomEnabled:true});
  if(paneId!=='candle_pane'){
    chart.getDom(paneId,'yAxis')?.setAttribute('data-indicator-scale',paneId);
    if(item.view?.order!==undefined)chart.setPaneOptions({id:paneId,order:item.view.order});
  }
}
export function mountIndicators(chart: Chart, onChange: () => void, current:()=>Interval, tree:()=>void, alert:(price:number)=>void) {
  const launch = document.getElementById('indicators') as HTMLButtonElement;
  const quick = document.getElementById('average') as HTMLButtonElement;
  const dialog = document.createElement('dialog');
  dialog.id = 'indicators-dialog';
  dialog.className = 'indicator-dialog';
  dialog.setAttribute('aria-labelledby', 'indicator-heading');
  dialog.innerHTML = uiMarkup(`<header><h2 id="indicator-heading">Индикаторы</h2><button id="indicator-close" type="button" class="icon-button" aria-label="Закрыть индикаторы">×</button></header>
    <div class="study-browse"><input type="search" placeholder="Поиск" id="study-search" aria-label="Поиск индикаторов">
      <div class="study-browser"><nav>
        <button data-group="all">Все индикаторы</button>
        <button data-group="fav">☆　Избранное</button>
        <button data-group="mine">⟨/⟩　Мои индикаторы</button>
        <button data-group="built">⌁　Теханализ</button>
        <button data-group="active">☷　На графике</button>
        <button id="study-new">＋ Создать индикатор</button>
        <button id="study-resume">Открыть редактор</button>
      </nav><div class="study-list"></div></div></div>
    <div id="active-indicators" aria-label="Активные индикаторы"></div>
    <p id="indicator-feedback" role="status" hidden></p>`);
  document.body.append(dialog);
  const container = dialog.querySelector<HTMLElement>('#active-indicators')!;
  dialog.querySelector('.study-browser')!.append(container);
  const feedback = dialog.querySelector<HTMLElement>('#indicator-feedback')!;
  const items = new Map<string, Indicator>();
  const chartHost = document.getElementById('chart')!;
  const plot = chartHost.parentElement!;
  const legend = document.getElementById('ohlc')!;
  const collapse=document.createElement('button');
  collapse.type='button';
  collapse.className='collapse-studies';
  collapse.hidden=true;
  const actions = document.createElement('div');
  actions.className = 'pane-indicators';
  plot.append(actions,collapse);
  chart.setStyles({ indicator: { tooltip: { showRule: 'none' } } });
  let focusedId: string | undefined;
  let returnFocus: HTMLElement | undefined;
  let reverseAxes = false;

  function configure(item: Indicator, create: boolean): boolean {
    const {id,kind,length,color} = item;
    const config = indicatorConfig(item,current());
    const {paneId} = config;
    if (!create) {
      // The library returns false for an accepted change that only schedules asynchronous calculation.
      if (!chart.getIndicators({ id, paneId }).length) return false;
      chart.overrideIndicator(config);
      const [updated] = chart.getIndicators({ id, paneId });
      if (updated?.visible !== config.visible) return false;
      if(kind==='CUSTOM'||kind==='MAPPER')return true;
      if(kind==='RSI')return updated.calcParams[0]===length;
      return kind === 'VOL' ? updated.styles?.bars?.[0]?.upColor === color &&
        updated.styles?.bars?.[0]?.downColor === (item.downColor ?? volumeDown)
        : updated?.calcParams[0] === length && updated?.styles?.lines?.[0]?.color === color;
    }
    if (chart.createIndicator(config, true) === null) return false;
    if (paneId !== 'candle_pane') {
      chart.setPaneOptions({ id: paneId, height: 104, minHeight: 2 });
    }
    alignIndicatorAxis(chart,item,reverseAxes);
    return true;
  }

  function notify(message: string): void {
    feedback.hidden = !message;
    feedback.textContent = message;
  }

  function persistIndicators(): void {
    const average = items.get(quickId);
    quick.setAttribute('aria-pressed', String(Boolean(average)));
    quick.textContent = `MA ${average?.length ?? 20}`;
    preferences.setItem(preference, JSON.stringify([...items.values()]));
    preferences.setItem('show-ma-20', String(Boolean(average)));
    onChange?.();
  }
  function save(): void {
    persistIndicators();
    renderPaneActions();
  }

  function add(item: Indicator): boolean {
    if (!configure(item, true)) { notify(uiText('Не удалось добавить индикатор.')); return false; }
    items.set(item.id, item);
    if(!restoring&&paneFor(item)!=='candle_pane')fitIndicators(chart,[...items.values()],plot.clientHeight);
    return true;
  }

  function remove(id: string): void {
    chart.removeIndicator({ id });
    const deleted=items.get(id);
    items.delete(id);
    editor.removed(id);
    if(deleted&&paneFor(deleted)!=='candle_pane')fitIndicators(chart,[...items.values()],plot.clientHeight);
    save();
  }

  function update(item: Indicator): boolean {
    const prior=items.get(item.id);
    if(!prior)return false;
    const recreate=paneFor(item)!==paneFor(prior)||item.view?.side!==prior.view?.side;
    if(recreate)chart.removeIndicator({id:item.id});
    if (!configure(item, recreate)) {
      if(recreate)configure(prior,true);
      notify(uiText('Не удалось обновить индикатор.'));
      return false;
    }
    items.set(item.id, item);
    if(recreate)fitIndicators(chart,[...items.values()],plot.clientHeight);
    else if(prior.view?.order!==item.view?.order)alignIndicatorAxis(chart,item,reverseAxes);
    save();
    return true;
  }

  function apply(study:StudyData,target?:string){
    const previous=target?items.get(target):undefined;
    if(target&&!previous)throw Error(uiText('Индикатор уже удалён. Добавьте его заново.'));
    if(previous?.study && study.source===previous.study.source)study={...previous.study,...study};
    const compiled=program(study);
    const base:Indicator={id:target??crypto.randomUUID(),kind:'CUSTOM',length:0,color:compiled.plots[0]?.color??catalog.CUSTOM.color,study};
    const item=previous?{...base,view:previous.view}:withDefaults(base);
    if(previous&&paneFor(previous)===paneFor(item)){
      if(!update(item))throw Error(uiText('Не удалось обновить индикатор.'));
    }else{
      if(previous)chart.removeIndicator({id:previous.id});
      if(!add(item)){
        if(previous)configure(previous,true);
        throw Error(uiText('Не удалось добавить индикатор.'));
      }
      save();
    }
    return item.id;
  }
  let category='all';
  const editor=mountStudyEditor(apply,()=>{category='mine';open();});
  const search=dialog.querySelector<HTMLInputElement>('#study-search')!;
  const results=dialog.querySelector<HTMLElement>('.study-list')!;
  const favorites=new Set<string>();
  try{
    const list=JSON.parse(preferences.getItem('study-favorites')??'[]');
    if(Array.isArray(list))for(const id of list)favorites.add(id);
  }catch{/* Empty on first use. */}
  function leave(action:()=>void){
    dialog.close();
    window.setTimeout(action,0);
  }
  function gallery(){
    const active=category==='active';
    container.hidden=!active;results.hidden=active;
    for(const button of dialog.querySelectorAll<HTMLButtonElement>('[data-group]')){
      button.setAttribute('aria-pressed',String(button.dataset.group===category));
      button.onclick=()=>{category=button.dataset.group!;search.value='';notify('');gallery();};
    }
    const match=(s:string)=>s.toLowerCase().includes(search.value.trim().toLowerCase());
    if(active){
      render();
      for(const row of container.querySelectorAll<HTMLElement>('.indicator-row'))row.hidden=!match(row.querySelector('strong')!.textContent!);
      return;
    }
    results.replaceChildren();
    function entry(id:string,title:string,label:string,addOne:()=>void,edit?:()=>void){
      if(category==='fav'&&!favorites.has(id)||!match(title+' '+label))return;
      const row=document.createElement('div');
      row.className='study-entry';row.dataset.study=id;
      const action=(text:string,tip:string,fn:()=>void)=>{
        const b=document.createElement('button');
        b.textContent=text;b.title=tip;b.setAttribute('aria-label',tip);b.onclick=fn;
        row.append(b);return b;
      };
      action(favorites.has(id)?'★':'☆',uiText('Избранное · ')+title,()=>{
        if(favorites.has(id))favorites.delete(id);else favorites.add(id);
        preferences.setItem('study-favorites',JSON.stringify([...favorites]));gallery();
      }).classList.toggle('starred',favorites.has(id));
      action(title,uiText('Добавить на график · ')+title,()=>{
        try{addOne();notify(uiText('Добавлено · ')+title+uiText('   ·   На графике ')+items.size);}
        catch(error){notify((error as Error).message);}
      }).className='study-add';
      const small=document.createElement('small');small.textContent=label;row.append(small);
      if(edit){
        action('</>',uiText('Открыть в редакторе'),edit);
        action('×',uiText('Удалить из библиотеки'),()=>{
          if(window.confirm(uiText('Удалить «')+title+uiText('» из библиотеки? Экземпляры на графиках сохранятся.'))){
            erase(id);favorites.delete(id);gallery();
          }
        });
      }
      results.append(row);
    }
    if(category!=='built')for(const file of library()){
      entry(file.id,file.name,uiText('Мои индикаторы'),()=>apply({libraryId:file.id,source:file.source}),()=>leave(()=>editor.open(file)));
    }
    if(category!=='mine')for(const kind of Object.keys(catalog) as Kind[]){
      if(kind==='CUSTOM')continue;
      const {label,length,color}=catalog[kind];
      entry(kind,label,kind==='MAPPER'?uiText('Структура рынка · HH HL LH LL'):kind==='MA'?'SMA · MA':kind,()=>{
        if(!add(withDefaults({id:crypto.randomUUID(),kind,length,color,...(kind==='MAPPER'?{mapper:mapperOptions()}:{})})))throw Error(uiText('Не удалось добавить индикатор.'));
        save();
      });
    }
    if(category!=='mine')for(const study of builtinStudies){
      entry(study.id,study.name,studyLanguage==='ru'?study.ru:study.label,()=>apply({source:study.source}));
    }
    if(!results.children.length){
      const empty=document.createElement('div');
      empty.className='study-empty';
      empty.innerHTML=uiMarkup('<svg width="62" height="62" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="12" width="48" height="40" rx="6"/><path d="M8 22h48M24 31l-6 6 6 6m16-12 6 6-6 6M34 28l-5 18"/></svg><strong></strong><button>Создать индикатор</button>');
      empty.querySelector('strong')!.textContent=search.value?uiText('Ничего не найдено'):category==='fav'?uiText('Отметьте индикатор звёздочкой'):uiText('У вас пока нет сохранённых индикаторов');
      empty.querySelector('button')!.onclick=()=>leave(editor.create);
      results.append(empty);
    }
  }
  search.oninput=gallery;
  search.onkeydown=e=>{if(e.key==='Enter'&&!results.hidden)results.querySelector<HTMLButtonElement>('.study-add')?.click();};
  dialog.querySelector<HTMLButtonElement>('#study-new')!.onclick=()=>leave(editor.create);
  dialog.querySelector<HTMLButtonElement>('#study-resume')!.onclick=()=>leave(()=>editor.open());

  function studyRow(item:Indicator,row:HTMLFormElement){
    const study=item.study!,calc=program(study);
    const title=document.createElement('strong');title.textContent=calc.title;row.append(title);
    const settings:Settings=Object.create(null);
    const controls:(()=>void)[]=[];
    const field=(title:string,input:HTMLElement)=>{
      const label=document.createElement('label');
      label.textContent=title;label.append(input);row.append(label);
    };
    let lastGroup='';
    for(const p of calc.params){
      if(p.group&&p.group!==lastGroup){
        const header=document.createElement('h4');
        header.textContent=lastGroup=p.group;row.append(header);
      }
      if(p.kind==='color'){
        const input=document.createElement('input');input.type='color';field(p.title,input);
        setSwatch(input,String(p.value));
        controls.push(()=>{settings[p.name]=swatchColor(input);});
      }else if(p.kind==='string'&&!p.options){
        const input=document.createElement('input');input.value=String(p.value);field(p.title,input);
        controls.push(()=>{settings[p.name]=input.value;});
      }else if(p.kind==='source'||p.kind==='string'){
        const select=document.createElement('select');
        for(const name of p.options??sources)select.add(new Option(name,name));
        select.value=String(p.value);field(p.title,select);
        controls.push(()=>{settings[p.name]=select.value;});
      }else{
        const input=document.createElement('input');
        input.type=p.kind==='bool'?'checkbox':'number';
        input.value=String(p.value);input.checked=!!p.value;
        input.step=p.kind==='int'?'1':'any';input.min=String(p.min);input.max=String(p.max);
        input.required=p.kind!=='bool';
        field(p.title,input);
        controls.push(()=>{settings[p.name]=p.kind==='bool'?+input.checked:input.valueAsNumber;});
      }
    }
    const colors=calc.plots.map(p=>{
      const input=document.createElement('input');input.type='color';field(p.name,input);
      setSwatch(input,p.color);return input;
    });
    if(calc.conditions.length){
      const summary=document.createElement('details'),title=document.createElement('summary');
      title.textContent=uiText('Условия сигналов · ')+calc.conditions.length;
      summary.append(title);
      for(const c of calc.conditions){
        const field=document.createElement('p');field.textContent=c.title+' — '+c.message;summary.append(field);
      }
      summary.append(uiText('Условия вычисляются на графике. Уведомления для них пока недоступны.'));
      row.append(summary);
    }
    const check=document.createElement('input');check.type='checkbox';check.checked=!item.hidden;field(uiText('Показывать на графике'),check);
    row.insertAdjacentHTML('beforeend','<button type="button" data-code>Исходный код</button><button type="submit">Применить</button><button type="button" data-remove>Удалить</button>');
    row.querySelector<HTMLButtonElement>('[data-code]')!.onclick=()=>leave(()=>editor.edit(study,item.id));
    row.onsubmit=e=>{
      e.preventDefault();
      controls.forEach(get=>get());
      try{
        const next={...study,settings,palette:colors.map(input=>swatchColor(input))};
        const color=program(next).plots[0]?.color??catalog.CUSTOM.color;
        if(!update({...item,study:next,color,hidden:!check.checked}))return;
        if(focusedId)dialog.close();else{gallery();notify(uiText('Настройки сохранены.'));}
      }catch(error){notify((error as Error).message);}
    };
  }

  function render(): void {
    container.replaceChildren();
    if (!items.size) {
      const empty = document.createElement('p');
      empty.className = 'indicator-empty';
      empty.textContent = uiText('Добавьте индикатор.');
      container.append(empty);
    }
    for (const item of items.values()) {

      const row = document.createElement('form');
      row.className = 'indicator-row';
      row.dataset.indicator = item.kind;
      row.dataset.indicatorId = item.id;
      if(item.kind==='MAPPER'){
        const title=document.createElement('strong');title.textContent=catalog.MAPPER.label;row.append(title);
        const toggle=document.createElement('button');toggle.type='button';toggle.textContent=item.hidden?uiText('Показать'):uiText('Скрыть');
        toggle.onclick=()=>{update({...item,hidden:!item.hidden});gallery();};
        row.append(toggle);
        row.insertAdjacentHTML('beforeend','<button type="button" data-remove>Удалить</button>');
      }else if(item.study)studyRow(item,row);
      else {
        row.innerHTML = uiMarkup(`<strong>${catalog[item.kind].label}</strong>
          <label${item.kind === 'VOL' ? ' hidden' : ''}>Период <input type="number" min="1" max="500" step="1" value="${item.length}" ${item.kind === 'VOL' ? 'disabled' : 'required'}></label>
          <label>${item.kind === 'VOL' ? uiText('Растущий') : uiText('Цвет')} <input type="color" data-up></label>
          ${item.kind === 'VOL' ? '<label>Нисходящий <input type="color" data-down></label>' : ''}
          <label class="indicator-visibility"><input type="checkbox" data-visible> Показывать на графике</label>
          <button type="submit">Применить</button><button type="button" data-remove>Удалить</button>`);
        const length = row.querySelector<HTMLInputElement>('[type=number]')!;
        const color = row.querySelector<HTMLInputElement>('[data-up]')!;
        const down = row.querySelector<HTMLInputElement>('[data-down]');
        const visible = row.querySelector<HTMLInputElement>('[data-visible]');
        setSwatch(color, item.color);
        if (down) setSwatch(down, item.downColor ?? volumeDown);
        if (visible) visible.checked = !item.hidden;
        row.addEventListener('submit', event => {
          event.preventDefault();
          const next = { ...item, length: item.kind === 'VOL' ? 0 : length.valueAsNumber, color: swatchColor(color) };
          if (down) next.downColor = swatchColor(down);
          if (visible) {
            if (visible.checked) delete next.hidden;
            else next.hidden = true;
          }
          if (!update(next)) return;
          if (focusedId) dialog.close();
          else notify(uiText('Настройки индикатора сохранены.'));
        });
      }
      row.querySelector('[data-remove]')!.addEventListener('click', () => {
        remove(item.id);
        if (focusedId) { dialog.close(); return; }
        gallery();
        if (!touchWeb()) search.focus();
        notify(uiText('Индикатор удалён.'));
      });
      const settings=document.createElement('button');
      settings.type='button';settings.textContent=uiText('Настройки…');
      settings.onclick=()=>leave(()=>open(items.get(item.id)));
      row.append(settings);
      container.append(row);
    }
  }

  const menu=mountIndicatorMenu();
  const indicatorTitle=(item:Indicator)=>item.study?program(item.study).title:catalog[item.kind].label;
  const defaultKey=(item:Indicator)=>'indicator-default:'+ (item.study?.libraryId??(item.study?indicatorTitle(item):item.kind));
  function factory(item:Indicator):Indicator{
    const {length,color}=catalog[item.kind];
    const study=item.study?{source:item.study.source,libraryId:item.study.libraryId}:undefined;
    return {...item,...(item.kind==='MAPPER'?{mapper:mapperOptions()}:{}),...(item.kind==='RSI'?{rsi:rsiOptions()}:{}),length,color:study?program(study).plots[0]?.color??color:color,downColor:undefined,study,
      view:{layer:item.view?.layer,side:item.view?.side,order:item.view?.order,paneHeight:item.view?.paneHeight,collapsed:item.view?.collapsed,pane:item.view?.pane}};
  }
  function withDefaults(item:Indicator){
    try{
      const data=JSON.parse(preferences.getItem(defaultKey(item))??'null');
      if(!data||data.kind!==item.kind||data.study?.source!==item.study?.source)return item;
      const [saved]=normalizeIndicators([{...data,id:item.id,hidden:false}]);
      if(saved)return {...saved,view:{...saved.view,layer:undefined,order:undefined,paneHeight:undefined,collapsed:undefined,pane:undefined,side:undefined}};
    }catch{/* Old defaults may be incompatible with this study revision. */}
    return item;
  }
  function info(item:Indicator){
    const panel=document.createElement('dialog');panel.className='iv-info';
    const title=document.createElement('h2');title.textContent=indicatorTitle(item);
    const details=document.createElement('p');
    const calc=item.study?program(item.study):undefined;
    details.textContent=calc?uiText('Пользовательский индикатор · ')+calc.params.length+uiText(' параметров'):
      ({MA:uiText('Среднее значение цены закрытия за выбранное число свечей.'),EMA:uiText('Средняя с повышенным весом последних цен закрытия.'),
        MAPPER:uiText('Разметка максимумов HH и LH, минимумов HL и LL и пробоев. Реализация TradingSketch по образцу SANCHO_DT. Расчёты могут отличаться от оригинала.'),
        RSI:uiText('Соотношение роста и снижения цены за выбранный период.'),VOL:uiText('Объём сделок по свечам.'),CUSTOM:''})[item.kind];
    panel.append(title,details);
    if(calc?.conditions.length){
      const h=document.createElement('h4');h.textContent=uiText('Условия сигналов');panel.append(h);
      for(const rule of calc.conditions){
        const p=document.createElement('p');p.textContent=rule.title+' — '+rule.message;panel.append(p);
      }
      panel.append(uiText('Уведомления для этих условий пока недоступны.'));
    }
    const ok=document.createElement('button');ok.textContent=uiText('Закрыть');ok.onclick=()=>panel.close();
    panel.append(ok);document.body.append(panel);panel.onclose=()=>panel.remove();openDialog(panel);
  }
  function layer(item:Indicator,mode:number){
    const ordered=[...items.values()].filter(i=>paneFor(item)===paneFor(i)).sort((a,b)=>(a.view?.layer??0)-(b.view?.layer??0));
    const at=ordered.indexOf(item);if(at<0)return;
    ordered.splice(at,1);ordered.splice(Math.max(0,at+mode),0,item);
    ordered.forEach((old,index)=>{
      const next={...old,view:{...old.view,layer:index+1}};
      configure(next,false);items.set(next.id,next);
    });
    save();
  }
  function move(item:Indicator,where:'up'|'down'|'chart'){
    const view={...item.view};
    if(where==='chart'){view.pane='chart';view.order=undefined;}
    else{
      view.pane='own';
      const orders=[...items.values()].map(i=>i.view?.order??0);
      view.order=where==='up'?Math.min(0,...orders)-1:Math.max(0,...orders)+1;
    }
    update({...item,view});
  }
  function copy(item:Indicator){
    if(add({...structuredClone(item),id:crypto.randomUUID()}))save();
  }
  function more(anchor:HTMLElement,item:Indicator){
    const builtin=builtinStudies.find(s=>s.source===item.study?.source);
    const key=item.study?.libraryId??builtin?.id??item.kind;
    const instance=chart.getIndicators({id:item.id})[0];
    const price=(instance?.result.at(-1) as Record<string,number>|undefined)?.[instance?.figures[0]?.key];
    const canFavorite=!item.study||!!builtin||library().some(d=>d.id===key);
    menu.open(anchor,{
      target:item,name:indicatorTitle(item),interval:current(),separate:paneFor(item)!=='candle_pane',
      favorite:favorites.has(key),toggleFavorite:canFavorite?()=>{
        if(favorites.has(key))favorites.delete(key);else favorites.add(key);
        preferences.setItem('study-favorites',JSON.stringify([...favorites]));
      }:undefined,
      alert:paneFor(item)==='candle_pane'&&item.kind!=='VOL'&&item.kind!=='RSI'&&item.kind!=='MAPPER'&&price!==undefined&&price>0?()=>alert(price):undefined,
      settings:()=>open(item),visibility:()=>open(item,'visibility'),info:()=>info(item),
      toggle:()=>update({...item,hidden:!item.hidden}),copy:()=>copy(item),remove:()=>remove(item.id),
      source:item.study?()=>editor.edit(item.study!,item.id):undefined,move:where=>move(item,where),
      layer:mode=>layer(item,mode),change:update,tree
    });
  }
  function open(item?: Indicator,page?:'visibility'): void {
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    focusedId = item?.id;
    dialog.dataset.single = String(Boolean(item));
    dialog.querySelector('h2')!.textContent = item ? labelOf(item) : uiText('Индикаторы');
    search.value='';
    notify('');
    if(item){
      container.hidden=false;
      inspectIndicator({dialog,host:container,item,interval:current(),title:item.kind==='RSI'?'RSI':indicatorTitle(item),error:notify,
        apply:update,preview:next=>{if(items.get(item.id)===item){configure(next,false);preview=next;updatePane();}},
        reset:()=>factory(item),saveDefault:next=>preferences.setItem(defaultKey(item),JSON.stringify(next))},page);
    }else{
      gallery();openDialog(dialog);if (!touchWeb()) search.focus();
    }
  }

  let preview:Indicator|undefined;
  const shortNumber = new Intl.NumberFormat(appLocale, { notation: 'compact', maximumFractionDigits: 2 });
  const plainNumber = new Intl.NumberFormat(appLocale, { maximumFractionDigits: 2 });
  let crosshairIndex: number | undefined;
  const paneRows = new Map<string, { element: HTMLElement; value: HTMLElement; args:HTMLElement; mark:HTMLElement; average:HTMLElement }>();
  const scales=document.createElement('div');scales.className='study-scale-marks';plot.append(scales);
  const numberFormats=Array.from({length:11},(_,digits)=>new Intl.NumberFormat(appLocale,{minimumFractionDigits:digits,maximumFractionDigits:digits}));
  function setText(node:HTMLElement,text:string){
    if(node.textContent!==text)node.textContent=text;
  }
  const layout = () => {
    const base = plot.getBoundingClientRect();
    const title = legend.getBoundingClientRect();
    const occupied = new Map<string, number>();
    const candle=chart.getDom('candle_pane','main')?.getBoundingClientRect();
    const total=[...items.values()].filter(i=>paneFor(i)==='candle_pane').length;
    const folded=collapse.getAttribute('aria-expanded')==='false';
    collapse.hidden=!candle?.height||total<1;
    const top=candle&&!legend.hidden?Math.max(candle.top,title.bottom+3):(candle?.top??0)+3;
    if(candle&&!collapse.hidden){
      collapse.title=folded?uiText('Показать названия индикаторов'):uiText('Свернуть названия индикаторов');
      setText(collapse,folded?'⌄ '+total:'⌃');
      collapse.style.top=Math.max(0,Math.min(candle.bottom-22,top+(folded?0:23*total))-base.top)+'px';
      collapse.style.left=candle.left-base.left+8+'px';
    }
    for (const [id, node] of paneRows) {
      const pane = paneFor(items.get(id)!);
      const rect = pane==='candle_pane'?candle:chart.getDom(pane, 'main')?.getBoundingClientRect();
      node.element.hidden = !rect || rect.height < 21;
      if (!rect) continue;
      const offset = occupied.get(pane) ?? 0;
      const first = pane === 'candle_pane' && !legend.hidden ? Math.max(rect.top, title.bottom + 3) : rect.top + 3;
      const reserve=pane==='candle_pane'&&!collapse.hidden?22:0;
      node.element.hidden ||= first+offset+21>rect.bottom-reserve||!!reserve&&folded;
      node.element.style.left = `${rect.left - base.left + 8}px`;
      node.element.style.top = `${first - base.top + offset}px`;
      node.element.style.maxWidth = `${Math.max(0, rect.width - 16)}px`;
      occupied.set(pane, offset + 23);
    }
  };
  collapse.onclick=()=>{
    collapse.setAttribute('aria-expanded',String(collapse.getAttribute('aria-expanded')==='false'));
    layout();
  };
  const updateValues = () => {
    for (const indicator of chart.getIndicators()) {
      const row = paneRows.get(indicator.id);
      const item = preview?.id===indicator.id?preview:items.get(indicator.id);
      if (!row || !item) continue;
      setText(row.args,argumentsOf(item));
      const format=item.view?.digits!==undefined?numberFormats[item.view.digits]:item.kind==='VOL'?shortNumber:plainNumber;
      const last = indicator.result.length - 1;
      if(item.kind==='RSI'){
        const config=item.rsi??rsiOptions();
        if(!indicator.visible){row.mark.hidden=row.average.hidden=true;setText(row.value,'');continue;}
        if(config.interval&&!fitsInside(current(),config.interval)){
          row.mark.hidden=row.average.hidden=true;
          setText(row.value,uiText('Выберите совместимый интервал RSI'));continue;
        }
        const fmt=numberFormats[item.view?.digits??2];
        const rect=chart.getDom(indicator.paneId,'main')?.getBoundingClientRect();
        const axis=chart.getYAxes({paneId:indicator.paneId,id:indicator.yAxisId})[0];
        const box=plot.getBoundingClientRect();
        let prior:number|undefined;
        let labelCount=0;
        let visibleTags=0;
        if(row.value.firstChild?.nodeType===Node.TEXT_NODE)row.value.replaceChildren();
        for(const [i,key] of ['rsi','ma'].entries()){
          if(item.view?.muted?.includes(i))continue;
          const color=i?config.colors[0]:item.color;
          const val=(indicator.result[Math.min(last,crosshairIndex??last)] as Record<string,number>)?.[key];
          if(item.view?.values!==false&&Number.isFinite(val)){
            const label=(row.value.children[labelCount++] as HTMLElement|undefined)??document.createElement('span');
            label.style.color=color;
            setText(label,fmt.format(val));
            if(!label.parentNode)row.value.append(label);
          }
          if(!rect?.height||item.view?.collapsed||item.view?.scale===false)continue;
          const value=(indicator.result[last] as Record<string,number>)?.[key];
          if(!Number.isFinite(value)||!axis)continue;
          let y=axis.convertToPixel(value);
          if(!Number.isFinite(y)||y<0||y>rect.height)continue;
          y=Math.max(9,Math.min(rect.height-9,y));
          if(prior!==undefined&&Math.abs(prior-y)<17){
            if(rect.height<35)continue;
            const first=Math.max(9,Math.min(rect.height-26,(y+prior-17)/2));
            const above=y<prior;
            row.mark.style.top=rect.top-box.top+first+(above?17:0)+'px';
            y=first+(above?0:17);
          }
          prior=y;
          const tag=i?row.average:row.mark;
          visibleTags|=1<<i;
          if(tag.hidden)tag.hidden=false;
          setText(tag,fmt.format(value));tag.style.background=color;
          tag.style.color=(parseInt(color.slice(1,3),16)*299+parseInt(color.slice(3,5),16)*587+parseInt(color.slice(5,7),16)*114)>150000?'#111':'white';
          tag.style.top=rect.top-box.top+y+'px';
          tag.style.left=(item.view?.side==='left'?rect.left-box.left-tag.offsetWidth:rect.right-box.left)+'px';
        }
        if(!(visibleTags&1)&&!row.mark.hidden)row.mark.hidden=true;
        if(!(visibleTags&2)&&!row.average.hidden)row.average.hidden=true;
        while(row.value.childElementCount>labelCount)row.value.lastElementChild!.remove();
        continue;
      }
      // The mapper has no continuous price series. Only report the actual
      // wick when the cursor is on a marked candle.
      const pivot=item.kind==='MAPPER'&&crosshairIndex!==undefined
        ?(indicator.result[crosshairIndex] as MapperRow|undefined)?.points?.[0]:undefined;
      const final=item.kind==='MAPPER'?pivot?.value:(indicator.result[last] as Record<string,number>|undefined)?.[indicator.figures[0]?.key];
      let markVisible=false;
      if(indicator.visible&&(item.view?.scale??item.kind==='MAPPER')&&Number.isFinite(final)){
        const rect=chart.getDom(indicator.paneId,'main')?.getBoundingClientRect();
        const axis=chart.getYAxes({paneId:indicator.paneId,id:indicator.yAxisId})[0];
        const y=axis?.convertToPixel(final!);
        if(rect?.height&&!item.view?.collapsed&&y>=0&&y<=rect.height){
          const box=plot.getBoundingClientRect();
          markVisible=true;
          if(row.mark.hidden)row.mark.hidden=false;
          setText(row.mark,format.format(final!));
          row.mark.style.top=rect.top-box.top+y+'px';
          row.mark.style.left=(item.view?.side==='left'?rect.left-box.left-row.mark.offsetWidth:rect.right-box.left)+'px';
          row.mark.style.background=pivot&&item.mapper?item.mapper.colors[(pivot.inner?2:0)+(pivot.bull?0:1)]:item.color;
        }
      }
      if(!markVisible&&!row.mark.hidden)row.mark.hidden=true;
      if(!indicator.visible||item.view?.values===false){setText(row.value,'');continue;}
      const index = Math.min(last, crosshairIndex ?? last);
      const result = indicator.result[index] as Record<string, unknown> | undefined;
      const value = item.kind==='MAPPER'?pivot?.value:result?.[indicator.figures[0]?.key];
      if(item.study&&program(item.study).conditions.length){
        const signals=program(item.study).conditions.filter((_,i)=>result?.['signal'+i]).map(c=>c.title);
        row.value.title=signals.join(' · ');
        if(!item.hidden&&signals.length){row.value.textContent=signals.join(' · ');continue;}
      }
      setText(row.value,!item.hidden && typeof value === 'number' && Number.isFinite(value)
        ? format.format(value) : '');
    }
  };
  const paneResize = new ResizeObserver(layout);
  let paneFrame:number|undefined;
  let layoutPending=false;
  const scheduleValues = () => {
    if(paneFrame!==undefined)return;
    paneFrame=requestAnimationFrame(()=>{
      paneFrame=undefined;
      if(layoutPending){layoutPending=false;layout();}
      updateValues();
    });
  };
  const updatePane = () => {layoutPending=true;scheduleValues();};
  chart.subscribeAction('onPaneDrag', updatePane);
  chart.subscribeAction('onVisibleRangeChange', updatePane);
  function inspect(index?:number){
    if(index===crosshairIndex)return;
    crosshairIndex=index;
    if(paneRows.size)scheduleValues();
  }
  const quote = document.getElementById('quote')!;
  new MutationObserver(()=>{if(paneRows.size)scheduleValues();}).observe(quote, { childList: true, subtree: true });

  const paneControls=mountPaneControls(chart,plot,()=>separatePanes([...items.values()]),
    item=>remove(item.id),persistIndicators,()=>{layout();updateValues();});
  function renderPaneActions() {
    paneControls.refresh();
    const active = document.activeElement as HTMLElement | null;
    const focused = active?.closest<HTMLElement>('[data-pane-indicator]')?.dataset.paneIndicator;
    const action = active?.dataset.indicatorAction;
    paneRows.clear();
    actions.replaceChildren();scales.replaceChildren();
    paneResize.disconnect();
    paneResize.observe(plot);
    paneResize.observe(legend);
    const panes = new Set<HTMLElement>();
    for (const item of items.values()) {
      const row = document.createElement('div');
      row.className = 'pane-indicator';
      row.dataset.paneIndicator = item.id;
      row.dataset.hidden = String(!shown(item,current()));
      row.tabIndex=0;
      const name = document.createElement('span');
      name.className = 'pane-indicator-name';
      name.textContent = item.study?indicatorTitle(item):displayName(item.kind);
      name.title=indicatorTitle(item);
      const args=document.createElement('span');args.className='pane-indicator-args';args.textContent=argumentsOf(item);
      const mark=document.createElement('span');mark.hidden=true;scales.append(mark);
      const average=document.createElement('span');average.hidden=true;
      if(item.kind==='RSI')scales.append(average);
      const value = document.createElement('output');
      value.className = 'pane-indicator-value';
      value.style.color = item.color;
      const controls = document.createElement('div');
      controls.className = 'pane-indicator-controls';
      const button = (id: string, label: string, icon: string, invoke: () => void) => {
        const control = document.createElement('button');
        control.type = 'button';
        control.dataset.indicatorAction = id;
        control.title = label;
        control.setAttribute('aria-label', label + ' · ' + labelOf(item));
        control.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${icon}</svg>`;
        control.addEventListener('click', invoke);
        controls.append(control);
        return control;
      };
      button('visibility', item.hidden ? uiText('Показать') : uiText('Скрыть'),
        '<path d="M2 12c3-5 6-7 10-7s7 2 10 7c-3 5-6 7-10 7s-7-2-10-7Z"/><circle cx="12" cy="12" r="2.5"/>' +
        (item.hidden ? '<path d="m4 4 16 16"/>' : ''), () => {
          const next = { ...item };
          if (!shown(item,current())) {delete next.hidden;if(!shown(next,current()))next.view={...next.view,ranges:{}};}
          else next.hidden = true;
          update(next);
        }).setAttribute('aria-pressed', String(shown(item,current())));
      button('settings', uiText('Настройки'), '<path d="m8 3-5 9 5 9h8l5-9-5-9Z"/><circle cx="12" cy="12" r="3"/>', () => open(item));
      if(item.study)button('code',uiText('Исходный код'),'<path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18"/>',()=>editor.edit(item.study!,item.id));
      button('remove', uiText('Удалить'), '<path d="M4 6h16M9 6V4h6v2M6 6l1 14h10l1-14M10 10v6m4-6v6"/>', () => { remove(item.id); launch.focus(); });
      const dots=button('more',uiText('Ещё'),'<circle cx="4" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="20" cy="12" r="1.5"/>',()=>more(dots,item));
      dots.setAttribute('aria-haspopup','menu');
      row.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();more(dots,item);};
      row.ondblclick=e=>{if(!(e.target as Element).closest('button'))open(item);};
      row.onkeydown=e=>{
        if(e.key==='Delete'||e.ctrlKey&&e.code==='KeyC'||e.key==='Enter'&&e.target===row){
          e.stopPropagation();e.preventDefault();
          if(e.key==='Delete')remove(item.id);else if(e.key==='Enter')open(item);else copy(item);
        }
      };
      row.append(name,args,value,controls);
      actions.append(row);
      paneRows.set(item.id, { element: row, value,args,mark,average });
      const pane = chart.getDom(paneFor(item), 'main');
      if (pane) panes.add(pane);
    }
    for (const pane of panes) paneResize.observe(pane);
    if (focused && action) paneRows.get(focused)?.element.querySelector<HTMLElement>(`[data-indicator-action="${action}"]`)?.focus();
    updatePane();
  }

  let restoring=false;
  function restoreAll(list:Indicator[]){
    restoring=true;
    try{for(const item of list)add(item);}
    finally{restoring=false;}
    fitIndicators(chart,[...items.values()],plot.clientHeight);
  }
  restoreAll(readIndicators());
  save();
  quick.addEventListener('click', () => {
    if (items.has(quickId)) remove(quickId);
    else if (add({ id: quickId, kind: 'MA', length: 20, color: catalog.MA.color })) save();
  });
  launch.addEventListener('click', () => open());
  dialog.querySelector('#indicator-close')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if(dialog.open)return;
    preview=undefined;updatePane();
    if (returnFocus?.isConnected) returnFocus.focus();
    else if (focusedId) (paneRows.get(focusedId)?.element.querySelector<HTMLElement>('[data-indicator-action="settings"]') ?? launch).focus();
  });
  let lastHeight=plot.clientHeight;
  new ResizeObserver(()=>{
    if(plot.clientHeight&&plot.clientHeight!==lastHeight){
      lastHeight=plot.clientHeight;
      fitIndicators(chart,[...items.values()],lastHeight);
    }
  }).observe(plot);
  return {
    inspect,
    refreshInterval(){
      for(const item of items.values())if(item.view?.ranges||item.kind==='RSI'||item.kind==='MAPPER')configure(item,false);
      renderPaneActions();
    },
    snapshot: () => structuredClone([...items.values()]),
    treeItems: () => [...items.values()].map(item => ({id:item.id,label:labelOf(item),hidden:!shown(item,current())})),
    setAxisReversed(reverse: boolean) {
      if (reverseAxes === reverse) return;
      reverseAxes = reverse;
      for (const paneId of new Set([...items.values()].map(paneFor))) {
        if (paneId !== 'candle_pane') chart.overrideYAxis({ paneId, position: 'right', reverse });
      }
    },
    restore(next: Indicator[]) {
      paneControls.exitMaximized();
      if (JSON.stringify(next) === JSON.stringify([...items.values()])) return;
      for (const id of items.keys()) chart.removeIndicator({ id });
      items.clear();
      editor.resetTarget();
      restoreAll(structuredClone(next));
      save();
    }
  };
}
