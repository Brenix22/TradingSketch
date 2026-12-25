import { compileStudy, suggestions, type Settings } from './study.ts';

export type StudyData={source:string;libraryId?:string;settings?:Settings;palette?:string[]};
type DocumentData={id:string;name:string;source:string};
type Saved=DocumentData & {versions:{source:string;at:number}[]};
const initial='//@version=6\nindicator("Мой индикатор")\nplot(close)';
const libraryKey='analogue-study-library-v1', draftKey='analogue-study-draft-v1';
function read(key:string){
  try{return JSON.parse(localStorage.getItem(key)??'null');}catch{return null;}
}
function valid(value:unknown):value is DocumentData & {dirty?:boolean;versions?:Saved['versions']}{
  const v=value as DocumentData;
  return !!v && typeof v.source==='string' && typeof v.name==='string' && typeof v.id==='string';
}
export function library():Saved[]{
  const saved=read(libraryKey);
  return Array.isArray(saved)?saved.filter(valid).map(d=>({...d,versions:Array.isArray(d.versions)?d.versions:[]})):[];
}
export function erase(id:string){
  localStorage.setItem(libraryKey,JSON.stringify(library().filter(v=>v.id!==id)));
  if(read(draftKey)?.id===id)localStorage.removeItem(draftKey);
}

const escapeHtml=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function paint(s:string){
  return s.replace(/\/\/.*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[a-zA-Z_][\w.]*|#[a-fA-F0-9]+|\d+(?:\.\d*)?|[<>&]/g,t=>{
    const tone=t.startsWith('//')?'comment':/^["']/.test(t)?'string':/^[\d#]|^(true|false|na)$/.test(t)?'number':
      /^(indicator|plot|input|ta|math|color|hline|nz|label|line|alertcondition|if|else|var)\b/.test(t)?'fn':'';
    return tone?'<span class="syn-'+tone+'">'+escapeHtml(t)+'</span>':escapeHtml(t);
  });
}

export function mountStudyEditor(apply:(study:StudyData,target?:string)=>string, browse:()=>void){
  const host=document.querySelector<HTMLElement>('.workspace')!;
  const dock=document.createElement('section');
  dock.id='study-editor';
  dock.hidden=true;
  dock.setAttribute('aria-label','Редактор индикаторов');
  dock.innerHTML='<div class="study-grip"></div>'+
    '<header><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 20h16M6 17l6-14 6 14H6zm6 0v3"/></svg><strong>Редактор индикаторов</strong><button data-act="fold" title="Свернуть">−</button><button data-act="close" title="Закрыть">×</button></header>'+
    '<div class="study-tools"><button data-act="menu" aria-haspopup="true"><span></span>⌄</button><button data-act="run" title="Ctrl+Enter">▷ Добавить на график</button><button data-act="save" title="Ctrl+S">Сохранить</button><button data-act="more" title="Ещё">•••</button></div>'+
    '<div class="study-menu" hidden></div>'+
    '<div class="study-code"><div class="study-lines"></div><pre aria-hidden="true"></pre><textarea aria-label="Код индикатора" wrap="off" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea></div>'+
    '<div class="study-note" role="status"></div><footer><button data-act="help">Справка</button><span></span>Market Lens · Pine 6 (частично)</footer>';
  host.append(dock);
  const input=dock.querySelector('textarea')!, pre=dock.querySelector('pre')!;
  const lines=dock.querySelector<HTMLElement>('.study-lines')!, note=dock.querySelector<HTMLElement>('.study-note')!;
  const popup=dock.querySelector<HTMLElement>('.study-menu')!;
  const btn=(name:string)=>dock.querySelector<HTMLButtonElement>('[data-act="'+name+'"]')!;
  const modal=document.createElement('dialog');
  modal.id='study-prompt';
  document.body.append(modal);
  function promptUser(title:string,choices:string[],name?:string){
    return new Promise<{choice:string;name:string}>(resolve=>{
      modal.innerHTML='<form method="dialog"><h3></h3><input required maxlength="120" aria-label="Название"><div></div></form>';
      modal.querySelector('h3')!.textContent=title;
      const field=modal.querySelector('input')!;
      field.disabled=field.hidden=name===undefined;
      field.value=name??'';
      for(const choice of choices){
        const b=document.createElement('button');
        b.value=b.textContent=choice;
        b.formNoValidate=choice==='Отмена';
        modal.querySelector('div')!.append(b);
      }
      modal.returnValue='';
      modal.querySelector('form')!.onsubmit=e=>{
        if((e.submitter as HTMLButtonElement)?.value==='Отмена')return;
        if(!field.disabled&&!field.value.trim()){e.preventDefault();field.focus();}
      };
      field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();modal.querySelector<HTMLButtonElement>('button:last-child')!.click();}};
      modal.onclose=()=>resolve({choice:modal.returnValue,name:field.value.trim()});
      modal.showModal();
      if(name!==undefined)field.select();
    });
  }
  let doc:DocumentData={id:'',source:initial,name:'Мой индикатор'},dirty=false,target:string|undefined;
  let placement=localStorage.getItem('study-dock')==='bottom'?'bottom':'right';
  let timer=0,loaded=false;
  function message(text='',error=false){
    note.textContent=text;
    note.dataset.error=String(error);
  }
  function sync(){
    lines.style.transform='translateY(-'+input.scrollTop+'px)';
    pre.style.transform='translate(-'+input.scrollLeft+'px,-'+input.scrollTop+'px)';
  }
  function caret(){
    const a=input.value.slice(0,input.selectionStart).split('\n');
    dock.querySelector('footer span')!.textContent='Стр. '+a.length+', стлб. '+(a.at(-1)!.length+1);
  }
  function heading(){
    btn('menu').querySelector('span')!.textContent=doc.name+(dirty?' •':'');
    btn('run').textContent=target?'↻ Обновить на графике':'▷ Добавить на график';
  }
  function draft(){
    try{localStorage.setItem(draftKey,JSON.stringify({...doc,source:input.value,dirty}));}
    catch{message('Не удалось записать черновик. Скопируйте код перед выходом.',true);}
  }
  function draw(){
    pre.innerHTML=paint(input.value)+'\n';
    lines.textContent=input.value.split('\n').map((_,i)=>i+1).join('\n');
    sync();caret();heading();
  }
  function load(next:DocumentData,changed=false,id?:string){
    clearTimeout(timer);
    loaded=true;doc=next;dirty=changed;target=id;
    input.value=doc.source;
    input.scrollTop=input.scrollLeft=0;
    message();draw();draft();input.focus();
  }
  async function save(mode='save'){
    let name=doc.name;
    if(!doc.id||mode!=='save'||!library().some(d=>d.id===doc.id)){
      try{if(!doc.id)name=compileStudy(input.value).title;}catch{/* Unfinished drafts may be saved. */}
      const answer=await promptUser(mode==='rename'?'Переименовать индикатор':'Сохранить индикатор',['Отмена','Сохранить'],name+(mode==='copy'?' — копия':''));
      if(answer.choice!=='Сохранить')return false;
      name=answer.name;
    }
    const list=library(),id=mode==='copy'||!doc.id?crypto.randomUUID():doc.id;
    const old=list.find(d=>d.id===id);
    const versions=old?.versions.slice()??[];
    if(old&&old.source!==input.value)versions.unshift({source:old.source,at:Date.now()});
    const next={id,name,source:input.value};
    try{
      localStorage.setItem(libraryKey,JSON.stringify([{...next,versions:versions.slice(0,20)},...list.filter(d=>d.id!==id)]));
    }catch{message('Недостаточно места для сохранения. Скопируйте код.',true);return false;}
    if(mode==='copy')target=undefined;
    doc=next;dirty=false;heading();draft();message('Сохранено на этом компьютере');input.focus();
    return true;
  }
  async function abandon(){
    if(!dirty)return true;
    const answer=await promptUser('Сохранить индикатор перед переходом?',['Отмена','Не сохранять','Сохранить']);
    return answer.choice==='Не сохранять'||(answer.choice==='Сохранить'&&await save());
  }
  function expand(){
    if(document.querySelector('#workspace-sidebar[aria-modal=true]'))document.getElementById('sidebar-close')?.click();
    dock.hidden=false;
    host.dataset.editor=placement;
    btn('fold').title='Свернуть';
    input.focus();
  }
  async function open(next?:DocumentData,id?:string){
    popup.hidden=true;
    expand();
    if(!loaded){
      const last=read(draftKey);
      if(valid(last))load(last,last.dirty===true);
      else load(doc);
    }
    if(next){
      if(!await abandon())return;
      load(next,false,id);
    }
  }
  function create(){return open({id:'',name:'Мой индикатор',source:initial});}
  function edit(data:StudyData,id:string){
    const file=library().find(d=>d.id===data.libraryId);
    return open({id:file?.id??'',name:file?.name??compileStudy(data.source).title,source:data.source},id);
  }
  function run(duplicate=false){
    try{
      const study:StudyData={source:input.value,libraryId:doc.id||undefined};
      compileStudy(study.source);
      const replace=duplicate?undefined:target;
      target=apply(study,replace);
      heading();message(replace?'Индикатор обновлён':'Индикатор добавлен на график');
    }catch(e){message((e as Error).message,true);}
  }
  function menuItem(label:string,action:()=>void,hint=''){
    const b=document.createElement('button'),small=document.createElement('small');
    b.textContent=label;small.textContent=hint;b.append(small);
    b.onclick=()=>{popup.hidden=true;action();};
    popup.append(b);
  }
  function showMenu(side='menu'){
    popup.replaceChildren();
    popup.classList.toggle('end',side==='more');
    popup.hidden=false;
  }
  function menu(side:string){
    if(!popup.hidden){popup.hidden=true;return;}
    showMenu(side);
    menuItem('Сохранить',()=>save(),'Ctrl+S');
    menuItem('Создать копию',()=>save('copy'));
    menuItem('Переименовать',()=>save('rename'));
    menuItem('История версий',()=>{
      showMenu();
      const versions=library().find(d=>d.id===doc.id)?.versions??[];
      if(!versions.length)popup.textContent='Предыдущих версий нет';
      for(const v of versions)menuItem(new Date(v.at).toLocaleString('ru-RU'),async()=>{
        if(await abandon())load({...doc,source:v.source},true);
      },'Открыть');
    });
    menuItem(placement==='right'?'Переместить вниз':'Переместить вправо',()=>{
      placement=placement==='right'?'bottom':'right';expand();localStorage.setItem('study-dock',placement);
    });
    popup.append(document.createElement('hr'));
    menuItem('Создать индикатор',create);
    menuItem('Добавить ещё один экземпляр',()=>run(true));
    menuItem('Открыть…',browse,'Ctrl+O');
    for(const d of library().slice(0,5))menuItem(d.name,()=>open(d));
  }
  btn('menu').onclick=()=>menu('menu');
  btn('more').onclick=()=>menu('more');
  btn('run').onclick=()=>run();
  btn('save').onclick=()=>save();
  btn('help').onclick=()=>{
    showMenu();
    popup.classList.remove('end');
    popup.innerHTML='<strong>Формулы Market Lens</strong><p>Одна команда на строку. overlay=true выводит линии поверх свечей. Ctrl+пробел открывает подсказки. Ctrl+Enter применяет код.</p><code>indicator("Средняя", overlay=true)\nn = input.int(20, "Период", minval=1)\nplot(ta.ema(close, n), color=color.blue)</code><p></p>';
    const example=document.createElement('code');
    example.textContent='indicator("MACD")\n[m, s, h] = ta.macd(close, 12, 26, 9)\nplot(h, style=plot.style_columns, color=h >= 0 ? color.teal : color.red)\nplot(m)\nplot(s, color=color.orange)';
    const heading=document.createElement('p');
    heading.textContent='Несколько значений и цвет по условию';
    const list=popup.querySelectorAll('p')[1];
    list.before(heading,example);
    list.textContent=suggestions.join(' · ');
  };
  btn('close').onclick=()=>{popup.hidden=true;dock.hidden=true;delete host.dataset.editor;};
  btn('fold').onclick=()=>{
    popup.hidden=true;
    if(host.dataset.editor==='fold')expand();
    else{host.dataset.editor='fold';btn('fold').title='Развернуть';}
  };
  input.onscroll=sync;
  input.onselectionchange=caret;
  input.oninput=()=>{
    dirty=true;draw();draft();message();clearTimeout(timer);
    timer=window.setTimeout(()=>{try{compileStudy(input.value);}catch(e){message((e as Error).message,true);}},420);
  };
  dock.onkeydown=e=>{
    e.stopPropagation();
    if(e.key==='Escape'){popup.hidden=true;return;}
    if(e.ctrlKey||e.metaKey){
      if(e.code==='KeyS'){e.preventDefault();void save();}
      if(e.code==='KeyO'){e.preventDefault();browse();}
      if(e.key==='Enter'){e.preventDefault();run();}
      if(e.code==='Space'&&e.target===input){
        e.preventDefault();showMenu();
        const end=input.selectionStart,prefix=input.value.slice(0,end).match(/[\w.]+$/)?.[0]??'';
        for(const word of suggestions.filter(s=>s.startsWith(prefix)))menuItem(word,()=>{
          input.focus();input.setSelectionRange(end-prefix.length,end);document.execCommand('insertText',false,word);
        });
        if(!popup.children.length)popup.hidden=true;
      }
    }
  };
  document.addEventListener('pointerdown',e=>{
    if(e.target instanceof Element&&!e.target.closest('.study-menu,[data-act=menu],[data-act=more]'))popup.hidden=true;
  },true);
  const grip=dock.querySelector<HTMLElement>('.study-grip')!;
  grip.onpointerdown=e=>grip.setPointerCapture(e.pointerId);
  grip.onpointermove=e=>{
    if(!grip.hasPointerCapture(e.pointerId))return;
    const rect=host.getBoundingClientRect();
    if(placement==='right')host.style.setProperty('--study-width',Math.round(rect.right-e.clientX)+'px');
    else host.style.setProperty('--study-height',Math.round(rect.bottom-e.clientY)+'px');
  };
  document.getElementById('study-editor-button')!.onclick=()=>open();
  return {create,open,edit,resetTarget(){target=undefined;heading();},removed(id:string){
    if(id===target){target=undefined;heading();}
  }};
}
