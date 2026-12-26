import { translate as uiText } from './i18n.ts';
import type { Chart, PaneOptions } from 'klinecharts';
import type { Indicator } from './indicators.mts';

const price='candle_pane';
const icons={
  up:[uiText('Переместить панель вверх'),'M8 14V2m-5 5 5-5 5 5'],
  down:[uiText('Переместить панель вниз'),'M8 2v12m-5-5 5 5 5-5'],
  remove:[uiText('Удалить панель'),'M2 4h12M6 4V2h4v2M4 4l1 10h6l1-10'],
  collapse:[uiText('Свернуть панель'),'M4 2l4 4 4-4M4 14l4-4 4 4'],
  maximize:[uiText('Развернуть панель'),'M2 6V3h12v3M2 10v3h12v-3'],
  restore:[uiText('Восстановить панель'),'M3 6V3h3m4 0h3v3m0 4v3h-3m-4 0H3v-3']
};
type Command=keyof typeof icons;
type Pane={item:Indicator;id:string};

export function fitPanes(chart:Chart, panes:Pane[], height:number) {
  if(!height||!panes.length)return;
  // A small cell may temporarily compress panes. Never overwrite the sizes chosen by dragging.
  const available=Math.max(2*panes.length,height-36-panes.length-Math.min(80,height*.25));
  const size=Math.max(2,Math.min(104,Math.floor((height-34)*.57/panes.length)-1));
  const wanted=panes.map(({item})=>item.view?.collapsed?28:item.view?.paneHeight??size);
  const minimum=Math.min(28,Math.floor(available/panes.length));
  const flexible=wanted.reduce((total,h)=>total+Math.max(0,h-minimum),0);
  const ratio=Math.min(1,(available-minimum*panes.length)/Math.max(1,flexible));
  for(const [i,{id,item}] of panes.entries()){
    const pixels=minimum+Math.floor(Math.max(0,wanted[i]-minimum)*ratio);
    const current=chart.getPaneOptions(id) as PaneOptions|null;
    if(!current)continue;
    const state=current.state==='maximize'?'maximize':item.view?.collapsed?'minimize':'normal';
    chart.setPaneOptions({id,height:pixels,minHeight:Math.min(pixels,28),state});
  }
}

export function mountPaneControls(chart:Chart,host:HTMLElement,panes:()=>Pane[],
  remove:(item:Indicator)=>void,persist:()=>void,afterLayout?:()=>void){
  const bars=new Map<string,HTMLElement>();
  // Reordering same-height panes changes their top without triggering a resize.
  const positions=new MutationObserver(schedule);
  let frame=0;
  let hoverY:number|undefined;
  const observer=new ResizeObserver(schedule);
  const options=(id:string)=>chart.getPaneOptions(id) as PaneOptions;
  function schedule(){
    if(!frame)frame=requestAnimationFrame(()=>{frame=0;layout();afterLayout?.();});
  }
  function hover(){
    for(const bar of bars.values()){
      const y=hoverY;
      bar.toggleAttribute('data-hover',y!==undefined && y>=Number(bar.dataset.start) && y<Number(bar.dataset.end));
    }
  }
  function layout(){
    const base=host.getBoundingClientRect();
    const candle=chart.getDom(price,'main')?.getBoundingClientRect();
    host.style.setProperty('--candle-top',Math.max(0,(candle?.top??base.top)-base.top)+'px');
    host.classList.toggle('pane-maximized',!!candle && !candle.height && !!bars.size);
    for(const [id,bar] of bars){
      const rect=chart.getDom(id,'main')?.getBoundingClientRect();
      bar.hidden=!rect||rect.height<16;
      if(!rect)continue;
      bar.dataset.start=String(rect.top-base.top);
      bar.dataset.end=String(rect.bottom-base.top);
      bar.style.top=rect.top-base.top+Math.min(4,Math.max(0,(rect.height-22)/2))+'px';
      // A crosshair can change scale width. Keep the buttons stationary under the pointer.
      bar.style.right=Math.min(68,Math.max(3,base.width-136))+'px';
    }
    hover();
  }
  function track(e:PointerEvent){hoverY=e.clientY-host.getBoundingClientRect().top;hover();}
  function leave(){hoverY=undefined;hover();}
  host.addEventListener('pointermove',track);
  host.addEventListener('pointerleave',leave);

  function ordered(){
    const list=[price,...panes().map(p=>p.id)];
    return list.sort((a,b)=>(options(a)?.order??0)-(options(b)?.order??0));
  }
  function act(id:string,key:Command){
    const list=panes();
    const target=list.find(p=>p.id===id);
    if(!target)return;
    const {item}=target;
    if(key==='remove'){ remove(item);return; }
    if(key==='up'||key==='down'){
      const ids=ordered(),i=ids.indexOf(id),j=i+(key==='up'?-1:1);
      if(!ids[j])return;
      [ids[i],ids[j]]=[ids[j],ids[i]];
      const origin=ids.indexOf(price);
      for(const pane of list){
        const order=ids.indexOf(pane.id)-origin;
        pane.item.view={...pane.item.view,order};
        chart.setPaneOptions({id:pane.id,order});
      }
    }else{
      const state=key==='maximize'?'maximize':key==='collapse'?'minimize':'normal';
      if(options(id).state!=='maximize'){
        item.view={...item.view,collapsed:state==='minimize'};
      }
      chart.setPaneOptions({id,state});
      fitPanes(chart,list,host.clientHeight);
    }
    refresh();
    persist();
  }
  function refresh(){
    observer.disconnect();positions.disconnect();
    observer.observe(host);
    const list=panes();
    const ids=ordered();
    for(const [id,bar] of bars)if(!ids.includes(id)){bar.remove();bars.delete(id);}
    for(const {id,item} of list){
      const main=chart.getDom(id,'main');
      if(!main)continue;
      observer.observe(main);
      const root=chart.getDom(id);
      if(root)positions.observe(root,{attributes:true,attributeFilter:['style']});
      const state=options(id).state;
      main.style.visibility=state==='minimize'?'hidden':'';
      const scale=chart.getDom(id,'yAxis');
      if(scale)scale.style.visibility=main.style.visibility;
      let bar=bars.get(id);
      if(!bar){
        bar=document.createElement('div');
        bar.className='pane-buttons';
        bar.dataset.pane=id;
        bar.role='group';
        bar.setAttribute('aria-label',uiText('Панель · ')+(item.kind==='VOL'?uiText('Объём'):item.kind));
        bar.onkeydown=e=>e.stopPropagation();
        bar.onclick=e=>e.stopPropagation();
        bars.set(id,bar);host.append(bar);
      }
      const keys:Command[]=[];
      if(state!=='maximize'){
        if(ids.indexOf(id)>0)keys.push('up');
        if(ids.at(-1)!==id)keys.push('down');
        keys.push('remove');
      }
      if(state==='normal')keys.push('collapse','maximize');else keys.push('restore');
      bar.replaceChildren();
      for(const key of keys){
        const [title,path]=icons[key];
        const button=document.createElement('button');
        button.type='button';button.title=title;button.setAttribute('aria-label',title);
        button.dataset.paneAction=key;
        button.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'+path+'"/></svg>';
        button.onclick=()=>act(id,key);
        bar.append(button);
      }
      if(!afterLayout){
        const name=document.createElement('span');
        name.className='pane-caption';
        name.textContent=item.kind==='VOL'?uiText('Объём'):item.kind+(item.length?' '+item.length:'');
        bar.append(name);
      }
    }
    schedule();
  }
  function resized(){
    let changed=false;
    for(const {id,item} of panes()){
      const pane=options(id);
      if(pane?.state!=='normal'||pane.height===item.view?.paneHeight)continue;
      item.view={...item.view,paneHeight:pane.height};
      changed=true;
    }
    if(changed)persist();
    schedule();
  }
  chart.subscribeAction('onPaneDrag',resized);
  function exitMaximized(){
    for(const {id} of panes()){
      if(options(id)?.state==='maximize'){
        chart.setPaneOptions({id,state:'normal'});
        fitPanes(chart,panes(),host.clientHeight);
        refresh();
        break;
      }
    }
  }
  return {refresh,exitMaximized,dispose(){
    chart.unsubscribeAction('onPaneDrag',resized);
    positions.disconnect();observer.disconnect();cancelAnimationFrame(frame);
    host.removeEventListener('pointermove',track);
    host.removeEventListener('pointerleave',leave);
    for(const bar of bars.values())bar.remove();
  }};
}
