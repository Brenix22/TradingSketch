import { openDialog } from './input-focus.mts';
import { translate as uiText } from './i18n.ts';
import { preferences } from './preferences.ts';
import {SUPPORTED_INTERVALS,fitsInside,type Interval} from './model.ts';
import {intervalLabel} from './timeframes.ts';
import {prices,smoothing,strokes,rsiOptions,type RsiOptions} from './rsi.ts';
import {mapperOptions,type MapperOptions} from './structure-mapper.ts';
import type { Indicator } from './indicators.mts';
import {compileStudy,sources,type Settings} from './study.ts';
import {units, type Unit, type IndicatorView, type Ranges} from './indicator-view.ts';
import {setSwatch,swatchColor} from './drawing-palette.mts';

type Options={
  interval:Interval; dialog:HTMLDialogElement; host:HTMLElement; item:Indicator; title:string;
  apply:(item:Indicator)=>boolean; preview:(item:Indicator)=>void;
  reset:()=>Indicator; saveDefault:(item:Indicator)=>void; error:(message:string)=>void;
};
type Page='arguments'|'style'|'visibility';
const tabs={arguments:uiText('Аргументы'),style:uiText('Стиль'),visibility:uiText('Видимость')};
const make=<K extends keyof HTMLElementTagNameMap>(tag:K,cls='',text='')=>{
  const el=document.createElement(tag);el.className=cls;
  if(text)el.textContent=text;
  return el;
};
function button(caption:string,action:()=>void){
  const b=make('button','',caption);
  b.type='button';b.onclick=action;return b;
}
function numeric(value:number,min:number,max:number,step='1'){
  const input=make('input');input.type='number';input.min=String(min);input.max=String(max);
  input.step=step;input.required=true;input.value=String(value);return input;
}
function choice(list:readonly string[],value:string){
  const el=make('select');
  for(const name of list)el.add(new Option(name,name));
  el.value=value;return el;
}
function check(parent:HTMLElement,text:string,checked:boolean){
  const label=make('label','iv-check');
  const input=make('input');input.type='checkbox';input.checked=checked;
  label.append(input,document.createTextNode(text));parent.append(label);return input;
}
function field(parent:HTMLElement,title:string,control:HTMLElement){
  const label=make('label','iv-field');label.append(make('span','',title),control);parent.append(label);
}
function swatch(color:string){
  const input=make('input');input.type='color';setSwatch(input,color);return input;
}

function select<T extends string>(labels:Record<T,string>,value:T){
  const el=make('select');
  for(const [key,text] of Object.entries<string>(labels))el.add(new Option(text,key));
  el.value=value;return el;
}

function mapperFields(base:Indicator,args:HTMLElement,style:HTMLElement){
  const cfg=mapperOptions(base.mapper);
  const row=(title:string,control:HTMLInputElement|HTMLSelectElement)=>{
    const wrap=make('div','mapper-row');
    const label=make('label','iv-field');
    label.append(make('span','',title),control);
    wrap.append(label);args.append(wrap);return wrap;
  };
  args.append(make('h4','',uiText('Структура рынка')));
  const length=choice(['3','5'],String(base.length));
  length.name='length';
  row(uiText('Длина свинга, свечей'),length);
  const internal=check(args,uiText('Внутренняя структура'),cfg.internal);
  internal.name='internal';
  const breaks=select({none:uiText('Нет'),solid:uiText('Линия'),dash:uiText('Пунктир'),dot:uiText('Точки')},cfg.breaks);
  breaks.name='breaks';
  const breakRow=row(uiText('Сломы структуры'),breaks);
  breakRow.classList.add('mapper-breaks');
  const labels=check(breakRow,uiText('Подписи'),cfg.labels);labels.name='labels';
  args.append(make('h4','',uiText('Оформление')));
  const abbreviations=select({text:uiText('Текст'),badge:uiText('Метка')},cfg.abbreviations);
  abbreviations.name='abbreviations';
  row(uiText('Аббревиатуры'),abbreviations);
  const marker=select({circle:uiText('Кружок'),triangle:uiText('Треугольник'),none:uiText('Нет')},cfg.marker);marker.name='marker';
  const size=numeric(cfg.size,1,10);size.name='size';
  size.setAttribute('aria-label',uiText('Размер маркера экстремума'));
  row(uiText('Маркер экстремума'),marker).append(size);
  const swingSize=numeric(cfg.swingSize,1,50),innerSize=numeric(cfg.innerSize,1,50);
  swingSize.name='swingSize';innerSize.name='innerSize';
  const colors=cfg.colors.map((c,i)=>{
    const el=swatch(c);
    el.name='color'+i;
    el.title=[uiText('Свинг · рост'),uiText('Свинг · снижение'),uiText('Внутренняя структура · против тренда'),uiText('Внутренняя структура · по тренду')][i];
    el.setAttribute('aria-label',el.title);
    return el;
  });
  row(uiText('Свинговая структура, px'),swingSize).append(colors[0],colors[1]);
  row(uiText('Внутренняя структура, px'),innerSize).append(colors[2],colors[3]);
  style.append(make('h4','',uiText('Графические объекты')));
  const marks=check(style,uiText('Метки на панели'),cfg.marks),lines=check(style,uiText('Линии'),cfg.lines);
  marks.name='marks';lines.name='lines';
  return (next:Indicator)=>{
    next.length=Number(length.value);
    next.mapper=mapperOptions({
      internal:internal.checked,breaks:breaks.value as MapperOptions['breaks'],
      labels:labels.checked,abbreviations:abbreviations.value as MapperOptions['abbreviations'],
      marker:marker.value as MapperOptions['marker'],size:size.valueAsNumber,
      swingSize:swingSize.valueAsNumber,innerSize:innerSize.valueAsNumber,
      colors:colors.map(c=>swatchColor(c)),marks:marks.checked,lines:lines.checked
    });
    next.color=next.mapper.colors[0];
  };
}

function rsiFields(base:Indicator,interval:Interval,args:HTMLElement,style:HTMLElement){
  const cfg=rsiOptions(base.rsi);
  args.append(make('h4','',uiText('Настройки RSI')));
  const length=numeric(base.length,1,500),source=select(prices,cfg.source);
  length.name='length';source.name='source';
  field(args,uiText('Длина RSI'),length);field(args,uiText('Данные'),source);
  const divergence=check(args,uiText('Рассчитать отклонение'),cfg.divergence);
  divergence.name='divergence';
  divergence.parentElement!.title=uiText('Бычьи и медвежьи дивергенции подтверждаются через 5 свечей после экстремума');
  args.append(make('h4','',uiText('Сглаживание')));
  const ma=select(smoothing,cfg.ma),period=numeric(cfg.period,1,500),dev=numeric(cfg.deviation,.001,50,'any');
  ma.name='ma';period.name='period';dev.name='deviation';
  field(args,uiText('Тип'),ma);field(args,uiText('Длина'),period);field(args,uiText('Боллиндж. станд. отклон.'),dev);
  args.append(make('h4','',uiText('Расчёты')));
  const tf=make('select');tf.name='interval';tf.add(new Option(uiText('График'),''));
  const available=SUPPORTED_INTERVALS.filter(k=>fitsInside(interval,k));
  if(cfg.interval&&!available.includes(cfg.interval))available.unshift(cfg.interval);
  for(const key of available){
    const option=new Option(intervalLabel(key),key);
    option.disabled=!fitsInside(interval,key);
    tf.add(option);
  }
  tf.value=cfg.interval??'';
  tf.title=uiText('Интервалы, которые можно собрать из целых свечей текущего графика');
  field(args,uiText('Интервал'),tf);
  const wait=check(args,uiText('Дождаться закрытия интервала'),cfg.wait);wait.name='wait';
  const colors=[base.color,...cfg.colors].map(c=>swatch(c));
  const levels=cfg.levels.map((v,i)=>{const el=numeric(v,0,100,'any');el.name='level'+i;return el;});
  const lines=['RSI',uiText('Средняя RSI'),uiText('Верхняя граница'),uiText('Средняя граница'),uiText('Нижняя граница'),uiText('Полосы Боллинджера')];
  const toggles:HTMLInputElement[]=[],widths:HTMLInputElement[]=[],patterns:HTMLSelectElement[]=[];
  const containers:HTMLElement[]=[];
  function row(index:number,title:string){
    const el=make('div','rsi-row');
    containers[index]=el;
    toggles[index]=check(el,title,!base.view?.muted?.includes(index));
    toggles[index].name='visible'+index;style.append(el);return el;
  }
  for(const [i,title] of lines.entries()){
    const el=row(i===5?8:i,title);
    const color=colors[i===5?10:i];color.title=title;color.setAttribute('aria-label',uiText('Цвет · ')+title);
    const width=numeric(base.view?.widths?.[i]??1,1,10);
    const pattern=select(strokes,cfg.patterns[i]);
    width.setAttribute('aria-label',uiText('Толщина · ')+title);pattern.setAttribute('aria-label',uiText('Тип линии · ')+title);
    patterns.push(pattern);widths.push(width);
    const sample=make('span','rsi-sample');
    const edit=button('',()=>{details.hidden=!details.hidden;edit.setAttribute('aria-expanded',String(!details.hidden));});
    edit.title=uiText('Тип и толщина · ')+title;edit.setAttribute('aria-label',edit.title);edit.setAttribute('aria-expanded','false');
    edit.append(sample);
    const details=make('div','rsi-details');details.hidden=true;
    details.append(pattern,width);
    function paint(){
      sample.style.borderTop=width.value+'px '+({solid:'solid',dot:'dotted',dash:'dashed'}[pattern.value])+' '+swatchColor(color);
    }
    for(const input of [color,width,pattern])input.addEventListener('input',paint);
    paint();
    el.append(color,edit);
    if(i>=2&&i<=4){
      levels[i-2].setAttribute('aria-label',title);el.append(levels[i-2]);
    }
    if(i===5){colors[11].title=uiText('Заливка полос');el.append(colors[11]);}
    el.append(details);
  }
  for(const [i,name] of [uiText('Фон RSI'),uiText('Градиент перекупленности'),uiText('Градиент перепроданности')].entries()){
    const el=row(i+5,name);
    for(const index of [[5],[6,7],[8,9]][i]){
      colors[index].title=name;colors[index].setAttribute('aria-label',name+' · '+(el.children.length));
      el.append(colors[index]);
    }
  }
  function sync(){
    period.disabled=ma.value==='none';dev.disabled=ma.value!=='BB';
    widths[1].disabled=period.disabled; widths[5].disabled=dev.disabled;
    containers[8].hidden=dev.disabled;
    containers[1].hidden=period.disabled;
    tf.setCustomValidity(tf.selectedOptions[0]?.disabled?uiText('Выберите интервал, совместимый с графиком'):'');
    const [upper,middle,lower]=levels.map(n=>n.valueAsNumber);
    levels[1].setCustomValidity(upper>middle&&middle>lower?'':uiText('Средняя граница должна быть между верхней и нижней'));
  }
  args.addEventListener('input',sync);style.addEventListener('input',sync);sync();
  return (next:Indicator,v:IndicatorView)=>{
    next.length=length.valueAsNumber;next.color=swatchColor(colors[0]);
    v.widths=widths.map((n,i)=>n.validity.valid?n.valueAsNumber:(base.view?.widths?.[i]??1));
    v.muted=toggles.flatMap((t,i)=>t.checked?[]:[i]);
    next.rsi=rsiOptions({
      source:source.value as RsiOptions['source'],divergence:divergence.checked,
      ma:ma.value as RsiOptions['ma'],period:period.valueAsNumber,deviation:dev.valueAsNumber,
      interval:tf.value as Interval,wait:wait.checked,levels:levels.map(n=>n.valueAsNumber),
      colors:colors.slice(1).map(c=>swatchColor(c)),patterns:patterns.map(n=>n.value as keyof typeof strokes)
    });
  };
}

function visibility(parent:HTMLElement,initial:Ranges){
  const result:Ranges={};
  for(const key of Object.keys(units) as Unit[]){
    const [name,max]=units[key],v=initial[key];
    const row=make('div','iv-range');parent.append(row);
    const enabled=check(row,name,v!==false);
    const [lo,hi]=v||[1,max];
    const a=numeric(lo,1,max),b=numeric(hi,1,max);
    const track=make('div','iv-track'),start=numeric(lo,1,max),end=numeric(hi,1,max);
    start.type=end.type='range';
    for(const input of [a,start])input.setAttribute('aria-label',name+uiText(' от'));
    for(const input of [b,end])input.setAttribute('aria-label',name+uiText(' до'));
    track.append(start,end);row.append(a,track,b);
    function sync(input?:HTMLInputElement){
      let min=Number(a.value),limit=Number(b.value);
      if(input===start)min=Number(start.value);
      if(input===end)limit=Number(end.value);
      min=Math.min(max,Math.max(1,Math.round(min)));
      limit=Math.min(max,Math.max(1,Math.round(limit)));
      if(min>limit){
        if(input===a||input===start)min=limit;else limit=min;
      }
      start.value=String(min);end.value=String(limit);
      if(input!==a||input.type==='range')a.value=start.value;
      if(input!==b||input.type==='range')b.value=end.value;
      a.setCustomValidity(min!==Number(a.value)?uiText('Проверьте нижнюю границу'):'');
      b.setCustomValidity(limit!==Number(b.value)?uiText('Проверьте верхнюю границу'):'');
      result[key]=enabled.checked?[min,limit]:false;
      for(const field of [a,b,start,end])field.disabled=!enabled.checked;
      track.style.setProperty('--from',((min-1)*100/(max-1))+'%');
      track.style.setProperty('--to',((limit-1)*100/(max-1))+'%');
      start.style.zIndex=min===max?'2':'';
    }
    for(const el of [enabled,a,b,start,end])el.oninput=()=>sync(el);
    sync();
  }
  return result;
}

export function inspectIndicator(options:Options,first?:Page){
  const {dialog,host,item,title,error}=options;
  const header=dialog.querySelector('header')!;
  const heading=header.querySelector('h2')!;
  heading.textContent=title;heading.title=title;
  dialog.style.inset=dialog.style.margin='';
  const pin=button('',()=>{
    const active=pin.getAttribute('aria-pressed')!=='true';
    pin.setAttribute('aria-pressed',String(active));pin.title=active?uiText('Открепить окно'):uiText('Закрепить окно');
    if(active)remember();else preferences.removeItem('indicator-settings-pos');
  });
  pin.className='iv-pin';pin.title=uiText('Закрепить окно');pin.setAttribute('aria-label',pin.title);
  pin.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 20l5-5m-4-4 8 8 1-5 5-5 2-1-5-5-1 2-5 5z"/></svg>';
  heading.after(pin);
  function remember(){
    const rect=dialog.getBoundingClientRect();
    preferences.setItem('indicator-settings-pos',JSON.stringify([rect.left,rect.top]));
  }
  function position(x:number,y:number){
    dialog.style.inset='auto';dialog.style.margin='0';
    dialog.style.left=Math.max(0,Math.min(innerWidth-dialog.offsetWidth,x))+'px';
    dialog.style.top=Math.max(0,Math.min(innerHeight-dialog.offsetHeight,y))+'px';
  }
  const abort=new AbortController(),signal=abort.signal;
  // The common dialog drag handler owns pointer capture on the header or title.
  header.addEventListener('lostpointercapture',()=>{
    if(pin.getAttribute('aria-pressed')==='true')remember();
  },{signal,capture:true});
  const constrain=()=>{
    if(dialog.style.left){const r=dialog.getBoundingClientRect();position(r.left,r.top);}
  };
  window.addEventListener('resize',constrain,{signal});
  let committed=false,previewed=false,timer=0;
  // The queued 'close' event can belong to an earlier use of this dialog.
  // Dispose this form synchronously when its own closing transition starts.
  dialog.addEventListener('beforetoggle',event=>{
    if((event as ToggleEvent).newState!=='closed')return;
    clearTimeout(timer);abort.abort();pin.remove();
    dialog.style.inset=dialog.style.margin='';
    if(!committed&&previewed)options.preview(item);
    host.replaceChildren();
  },{signal});
  function render(base:Indicator,page?:Page){
    const view=base.view??{};
    const program=base.study?compileStudy(base.study.source,base.study.settings,base.study.palette):undefined;
    const form=make('form','indicator-row iv-form');
    form.dataset.indicator=item.kind;form.dataset.indicatorId=item.id;
    form.noValidate=true;
    const strip=make('nav','iv-tabs');
    strip.setAttribute('role','tablist');
    const body=make('div','iv-body');
    const pages={arguments:make('section'),style:make('section'),visibility:make('section')};
    const args=pages.arguments,style=pages.style;
    const foot=make('footer','iv-footer');
    form.append(strip,body,foot);host.replaceChildren(form);
    const reads:((draft:Indicator,settings:Settings)=>void)[]=[];
    const volume=base.kind==='VOL';
    const readRsi=base.kind==='RSI'?rsiFields(base,options.interval,args,style):undefined;
    const readMapper=base.kind==='MAPPER'?mapperFields(base,args,style):undefined;
    if(!program&&!volume&&!readRsi&&!readMapper){
      const length=numeric(base.length,1,500);
      field(args,uiText('Длина'),length);reads.push(d=>{d.length=length.valueAsNumber;});
    }
    let group='';
    for(const p of program?.params??[]){
      if(p.group&&p.group!==group)args.append(make('h4','',group=p.group));
      if(p.kind==='bool'){
        const input=check(args,p.title,!!p.value);
        reads.push((_,settings)=>{settings[p.name]=+input.checked;});
      }else if(p.kind==='color'){
        const input=swatch(String(p.value));field(args,p.title,input);
        reads.push((_,settings)=>{settings[p.name]=swatchColor(input);});
      }else if(p.kind==='source'||p.options){
        const select=choice(p.options??sources,String(p.value));field(args,p.title,select);
        reads.push((_,settings)=>{settings[p.name]=select.value;});
      }else if(p.kind==='string'){
        const input=make('input');input.value=String(p.value);field(args,p.title,input);
        reads.push((_,settings)=>{settings[p.name]=input.value;});
      }else{
        const input=numeric(Number(p.value),p.min,p.max,p.kind==='int'?'1':'any');
        field(args,p.title,input);reads.push((_,settings)=>{settings[p.name]=input.valueAsNumber;});
      }
      if(p.tooltip&&args.lastElementChild)args.lastElementChild.setAttribute('title',p.tooltip);
    }
    const graphics=base.study?.source??'';
    const flags:((v:IndicatorView)=>void)[]=[];
    function flag(key:'lines'|'labels'|'scale'|'values'|'args',name:string,defaultOn=true){
      const input=check(style,name,view[key]??defaultOn);
      input.dataset.option=key;flags.push(v=>{v[key]=input.checked;});
    }
    if(/(?:line|label)\.new\s*\(/.test(graphics)){
      style.append(make('h4','',uiText('Графические объекты')));
      if(/label\.new\s*\(/.test(graphics))flag('labels',uiText('Метки на панели'));
      if(/line\.new\s*\(/.test(graphics))flag('lines',uiText('Линии'));
    }
    if(volume){
      for(const down of [false,true]){
        const color=swatch(down?base.downColor??'#f7a9a7':base.color);
        color.dataset[down?'down':'up']='';field(style,down?uiText('Нисходящий'):uiText('Растущий'),color);
        reads.push(d=>{if(down)d.downColor=swatchColor(color);else d.color=swatchColor(color);});
      }
    }
    const plots=program?.plots??(volume||readRsi||readMapper?[]:[{name:title,color:base.color,width:2}]);
    for(const [i,p] of plots.entries()){
      const line=make('div','iv-line');
      const visible=check(line,p.name,!view.muted?.includes(i));
      const color=swatch(p.color);color.title=p.name;
      if(!program)color.dataset.up='';
      const width=numeric(view.widths?.[i]??p.width,1,10);
      width.title=uiText('Толщина линии');width.setAttribute('aria-label',uiText('Толщина · ')+p.name);
      if('choice' in p&&p.choice!==undefined)line.append(make('span','',uiText('Цвет по условию')));
      else line.append(color);
      line.append(width);style.append(line);
      reads.push(d=>{
        const hex=swatchColor(color);
        if(i===0)d.color=hex;
        if(d.study)d.study.palette![i]=hex;
      });
      flags.push(v=>{v.widths![i]=width.valueAsNumber;if(!visible.checked)v.muted!.push(i);});
    }
    style.append(make('h4','',uiText('Выходные значения')));
    const precision=choice([uiText('По умолчанию'),...Array.from({length:11},(_,i)=>String(i))],String(view.digits??uiText('По умолчанию')));
    field(style,uiText('Точность'),precision);
    if(plots.length||volume||readRsi||readMapper){
      flag('scale',uiText('Метки на ценовой шкале'),!!readRsi||!!readMapper);
      flag('values',uiText('Значения в строке статуса'));
    }
    if(args.children.length){
      style.append(make('h4','',uiText('Значения аргументов')));
      flag('args',uiText('Аргументы в строке статуса'));
    }
    const ranges=visibility(pages.visibility,view.ranges??{});
    let current:Page=page??(args.children.length?'arguments':'style');
    if(current==='arguments'&&!args.children.length)current='style';
    function select(key:Page){
      current=key;
      for(const node of strip.querySelectorAll('button'))node.setAttribute('aria-selected',String(node.dataset.page===key));
      for(const section of Object.values(pages))section.hidden=section!==pages[key];
      dialog.dataset.page=key;
      body.scrollTop=0;constrain();
    }
    for(const key of Object.keys(tabs) as Page[]){
      if(key==='arguments'&&!args.children.length)continue;
      const tab=button(tabs[key],()=>select(key));
      tab.dataset.page=key;tab.setAttribute('role','tab');
      strip.append(tab);pages[key].dataset.page=key;pages[key].setAttribute('role','tabpanel');body.append(pages[key]);
    }
    strip.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      const list=[...strip.querySelectorAll('button')],index=list.indexOf(e.target as HTMLButtonElement);
      const b=list[(index+(e.key==='ArrowRight'?1:-1)+list.length)%list.length];
      b.click();b.focus();
    };
    select(current);
    function draft(){
      const settings:Settings=Object.create(null);
      const next:Indicator=structuredClone(base);
      if(next.study){next.study.settings=settings;next.study.palette=[];}
      const v:IndicatorView={...view,ranges:{...ranges},muted:[],widths:[]};
      if(precision.selectedIndex>0)v.digits=Number(precision.value);else delete v.digits;
      for(const read of reads)read(next,settings);
      for(const flag of flags)flag(v);
      readRsi?.(next,v);
      readMapper?.(next);
      next.view=v;
      if(next.study){
        const defaults=compileStudy(next.study.source,settings);
        const changedInput=program?.params.some(p=>p.kind==='color'&&settings[p.name]!==p.value);
        if(changedInput&&base.study){
          const previous=compileStudy(base.study.source,base.study.settings);
          next.study.palette=defaults.plots.map((plot,i)=>{
            const picked=next.study!.palette![i];
            return picked===previous.plots[i]?.color?plot.color:picked;
          });
          next.color=next.study.palette[0]??next.color;
        }
      }
      return next;
    }
    function preview(){
      clearTimeout(timer);
      if(!form.checkValidity())return;
      try{previewed=true;options.preview(draft());error('');}catch(e){error((e as Error).message);}
    }
    form.oninput=()=>{clearTimeout(timer);timer=window.setTimeout(preview,85);};
    form.onsubmit=e=>{
      e.preventDefault();clearTimeout(timer);
      const invalid=form.querySelector<HTMLInputElement>(':invalid');
      if(invalid){
        select(invalid.closest('section')!.dataset.page as Page);
        const details=invalid.closest<HTMLElement>('.rsi-details');
        if(details){
          details.hidden=false;
          details.parentElement?.querySelector('[aria-expanded]')?.setAttribute('aria-expanded','true');
        }
        invalid.reportValidity();return;
      }
      try{if(options.apply(draft())){committed=true;dialog.close();}}catch(e){error((e as Error).message);}
    };
    const defaults=make('div','iv-defaults');
    defaults.hidden=true;
    const toggle=button(uiText('По умолчанию  ⌄'),()=>{defaults.hidden=!defaults.hidden;});
    toggle.title=uiText('Значения по умолчанию');
    defaults.append(button(uiText('Сохранить по умолчанию'),()=>{
      if(!form.checkValidity()){error(uiText('Проверьте параметры индикатора'));return;}
      try{options.saveDefault(draft());defaults.hidden=true;error(uiText('Настройки по умолчанию сохранены.'));}
      catch(e){error((e as Error).message);}
    }),button(uiText('Вернуть исходные значения'),()=>{
      clearTimeout(timer);const fresh=options.reset();error('');render(fresh,current);
      previewed=true;options.preview(fresh);
    }));
    const ok=make('button','',uiText('Ок'));ok.type='submit';
    foot.append(toggle,defaults,button(uiText('Отмена'),()=>dialog.close()),ok);
    form.onclick=e=>{if(e.target!==toggle&&!defaults.contains(e.target as Node))defaults.hidden=true;};
  }
  render(item,first);
  openDialog(dialog);
  try{
    const coords=JSON.parse(preferences.getItem('indicator-settings-pos')??'null');
    if(Array.isArray(coords)&&coords.length===2&&coords.every(Number.isFinite)){
      position(coords[0],coords[1]);pin.setAttribute('aria-pressed','true');pin.title=uiText('Открепить окно');
    }
  }catch{/* Open centered with invalid coordinates. */}
}
