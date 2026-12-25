import type { Chart, Crosshair, KLineData } from 'klinecharts';
import { bucketStart, type Page, type Interval } from './model.ts';
import { cells, defaultLinks, type Arrangement, type Layout } from './layouts.ts';
import { mountLayoutMenu } from './layout-menu.mts';
import { caption, mountPanel, sameMarket, type PanelOptions, type Viewport } from './chart-panel.mts';
import type { PanelView } from './chart-tabs.mts';

type State=Arrangement<PanelView>;
type Options = Omit<PanelOptions,'onReady'> & {
  read:()=>PanelView; remember:()=>void;
  apply:(view:PanelView,viewport?:Viewport,page?:Page)=>void;
  page:()=>Page|undefined; capture:()=>Viewport|undefined;
  cache:(i:number,view:PanelView,value?:Viewport)=>Viewport|undefined;
  highlight:(bar?:KLineData)=>void;
};
const paneId='candle_pane';
const width=(chart:Chart)=>chart.getSize(paneId,'main')?.width ?? 0;
const xAt=(chart:Chart,timestamp:number)=>(chart.convertToPixel({timestamp},{paneId}) as {x?:number}).x;
const fresh=(view:PanelView):State=>({mode:'c1',panels:[view],selected:0,ratio:.5,links:{...defaultLinks}});

export function mountSplitScreen(options:Options) {
  const {primary,content}=options;
  const grid=document.createElement('div');
  grid.className='chart-grid';
  content.before(grid);
  grid.append(content);
  const title=document.createElement('div');
  title.className='panel-caption';
  content.append(title);
  const grip=document.createElement('div');
  grip.className='split-grip';
  grip.role='separator';
  grip.tabIndex=0;
  grip.setAttribute('aria-label','Изменить размеры графиков');
  grip.setAttribute('aria-valuemin','18');
  grip.setAttribute('aria-valuemax','82');
  grid.append(grip);

  const others=new Map<number,ReturnType<typeof mountPanel>>();
  let state=fresh(options.read());
  let switching=false;
  let aligning=false;
  let frame=0;
  let drawnBy:Chart|undefined;
  const visible=()=>cells(state.mode,state.ratio);
  const panel=(i:number)=>i===state.selected?primary:others.get(i)?.chart;
  const count=()=>visible().length;

  // Copy the market/interval only when the corresponding link is active.
  function reconcile() {
    const active=state.panels[state.selected];
    title.textContent=caption(active);
    title.hidden=count()===1;
    title.style.color=options.settings().scaleColor;
    for (let i=0;i<count();i++) {
      if (i===state.selected) continue;
      const view=state.panels[i] ??= structuredClone(active);
      if (state.links.instrument) { view.source=active.source; view.symbol=active.symbol; }
      if (state.links.interval) view.interval=active.interval;
      const other=others.get(i);
      if (other && !sameMarket(other.view,view)) remove(i);
      if (!others.has(i)) create(i,view);
    }
  }

  function storeViews() {
    state.panels[state.selected]=options.read();
    for (const [i,other] of others) {
      state.panels[i].indicators=structuredClone(other.view.indicators);
      state.panels[i].zoom=other.chart.getBarSpace().bar;
      options.cache(i,other.view,other.viewport());
    }
  }

  function position(element:HTMLElement,index:number) {
    const {x,y,w,h}=visible()[index];
    Object.assign(element.style,{left:'calc('+x*100+'% + '+(x?1:0)+'px)',top:'calc('+y*100+'% + '+(y?1:0)+'px)',
      width:'calc('+w*100+'% - '+((x?1:0)+(x+w<.999?1:0))+'px)',
      height:'calc('+h*100+'% - '+((y?1:0)+(y+h<.999?1:0))+'px)'});
    element.dataset.panel=String(index);
  }
  function arrange() {
    grid.classList.toggle('split',count()>1);
    grid.dataset.layout=state.mode;
    position(content,state.selected);
    for(const [i,p] of others) position(p.element,i);
    grip.hidden=count()!==2;
    const columns=state.mode==='c11';
    grip.setAttribute('aria-orientation',columns?'vertical':'horizontal');
    grip.setAttribute('aria-valuenow',String(Math.round(state.ratio*100)));
    grip.style.left=columns?state.ratio*100+'%':'';
    grip.style.top=columns?'':state.ratio*100+'%';
  }

  function remove(i:number) {
    const item=others.get(i);
    if (!item) return;
    if (drawnBy===item.chart) clearCrosshair();
    others.delete(i);
    item.dispose();
  }
  function create(i:number, view:PanelView, saved?:Viewport, seed?:Page) {
    const node=document.createElement('div');
    node.className='other-chart';
    node.tabIndex=0;
    node.role='group';
    position(node,i);
    grid.append(node);
    const item=mountPanel({...options,onReady:()=>queueAlignment(primary)},i,node,structuredClone(view),saved??options.cache(i,view),seed);
    others.set(i,item);
    listen(item.chart,node);
    let down:{x:number;y:number}|undefined;
    node.addEventListener('pointerdown',e=>{ if(e.button===0) down={x:e.clientX,y:e.clientY}; },true);
    node.addEventListener('click',e=>{
      // Keep the original axis under the pointer for the second click (auto scale).
      if (e.target instanceof Element && e.target.closest('[data-price-scale],[data-indicator-scale]')) {
        down=undefined;
        return;
      }
      if (!down || Math.hypot(e.clientX-down.x,e.clientY-down.y)<5) select(i);
      down=undefined;
    });
    node.addEventListener('keydown',e=>{
      if(e.key==='Enter'){e.preventDefault();select(i);}
    });
  }

  // The full drawing/editor controls belong to one panel. Hand its place to
  // a companion chart, retaining both visible time anchors and warm candles.
  function select(index:number) {
    const next=others.get(index);
    if (!next || switching || document.querySelector('dialog[open]')) return;
    clearCrosshair();
    storeViews();
    const previous=state.selected;
    const oldData=options.page(), oldView=options.capture();
    options.remember();
    const newData=next.page(), newView=next.viewport();
    const target=state.panels[index];
    switching=true;
    try {
      remove(index);
      state.selected=index;
      position(content,index);
      primary.resize();
      create(previous,state.panels[previous],oldView,oldData);
      options.apply(target,newView,newData);
    } finally { switching=false; }
    reconcile();
    options.persist();
    document.getElementById('chart')!.focus({preventScroll:true});
  }

  function change(mode:Layout) {
    if (state.mode===mode) return;
    storeViews();
    const size=cells(mode).length;
    if (state.selected>=size) select(0);
    for (const i of others.keys()) if (i>=size) remove(i);
    state.mode=mode;
    arrange();
    reconcile();
    render(mode,state.links);
    options.persist();
    queueAlignment(primary);
  }
  const render=mountLayoutMenu(change,key=>{
    state.links[key]=!state.links[key];
    if (key==='crosshair') clearCrosshair();
    storeViews();
    reconcile();
    render(state.mode,state.links);
    options.persist();
    if (state.links[key]) queueAlignment(primary);
  });

  function ratio(value:number) {
    state.ratio=Math.min(.82,Math.max(.18,value));
    arrange();
    queueAlignment(primary);
  }
  let dragging:number|undefined;
  grip.onpointerdown=e=>{
    if (e.button!==0 || dragging!==undefined) return;
    e.preventDefault();
    dragging=e.pointerId;
    grip.setPointerCapture(e.pointerId);
  };
  window.addEventListener('pointermove',e=>{
    if (dragging!==e.pointerId) return;
    const rect=grid.getBoundingClientRect();
    ratio(state.mode==='c11'?(e.clientX-rect.left)/rect.width:(e.clientY-rect.top)/rect.height);
  });
  function finishResize(e:PointerEvent) {
    if (dragging!==e.pointerId) return;
    dragging=undefined;
    options.persist();
  }
  window.addEventListener('pointerup',finishResize,true);
  window.addEventListener('pointercancel',finishResize,true);
  grip.onlostpointercapture=finishResize;
  grip.ondblclick=()=>{ratio(.5);options.persist();};
  grip.onkeydown=e=>{
    if (!['ArrowLeft','ArrowUp','ArrowDown','ArrowRight'].includes(e.key)) return;
    e.preventDefault();e.stopPropagation();
    ratio(state.ratio+(['ArrowLeft','ArrowUp'].includes(e.key)?-.025:.025));
    options.persist();
  };

  function clearCrosshair() {
    if (!drawnBy) return;
    for (let i=0;i<count();i++) {
      const chart=panel(i);
      if (chart && chart!==drawnBy) linkedCursor(i,chart);
    }
    drawnBy=undefined;
  }

  function linkedCursor(index:number, target:Chart, x?:number) {
    // KLineChart suppresses callbacks for an externally set cursor. Update
    // its OHLC legend as well, without echoing the move to the source.
    const point=x===undefined?null:{x,paneId:'linked-time'};
    target.executeAction('onCrosshairChange',point as Crosshair);
    const pos=x===undefined?undefined:target.convertFromPixel([{x}],{paneId});
    const bar=target.getDataList()[(Array.isArray(pos)?pos[0]:pos)?.dataIndex??-1];
    if (target===primary) options.highlight(bar);
    else others.get(index)?.highlight(bar);
  }

  function listen(chart:Chart,node:HTMLElement) {
    chart.subscribeAction('onCrosshairChange',event=>{
      if (!others.size || !state.links.crosshair || !options.settings().crosshair) return;
      const cursor=event as Crosshair|null;
      const position=cursor?.x===undefined||cursor.timestamp!==undefined||cursor.kLineData?.timestamp!==undefined
        ? undefined : chart.convertFromPixel([{x:cursor.x}],{paneId});
      const timestamp=cursor?.timestamp ?? cursor?.kLineData?.timestamp ?? (Array.isArray(position)?position[0]:position)?.timestamp;
      if (timestamp===undefined || !cursor?.paneId) {
        if (chart===drawnBy) clearCrosshair();
        return;
      }
      drawnBy=chart;
      for(let i=0;i<count();i++) {
        const target=panel(i);
        if (!target || target===chart || !target.getDataList().length) continue;
        const time=bucketStart(timestamp,state.panels[i].interval);
        const x=xAt(target,time);
        linkedCursor(i,target,x!==undefined && x>=0 && x<width(target)?x:undefined);
      }
    });
    node.addEventListener('pointerleave',()=>{ if (drawnBy===chart) clearCrosshair(); });
    for (const event of ['onZoom','onScroll'] as const) chart.subscribeAction(event,()=>queueAlignment(chart));
  }
  listen(primary,content);

  function queueAlignment(origin:Chart) {
    if (aligning || switching || !(state.links.range || state.links.time) || !others.size) return;
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{
      if (origin!==primary && ![...others.values()].some(p=>p.chart===origin)) return;
      aligning=true;
      try { align(origin); } finally { aligning=false; }
    });
  }

  function align(origin:Chart) {
    const {from,to}=origin.getVisibleRange();
    const data=origin.getDataList();
    const left=data[from]?.timestamp, right=data[to-1]?.timestamp;
    if (left===undefined || right===undefined || !width(origin)) return;
    const end=xAt(origin,right),start=xAt(origin,left);
    if (end===undefined || start===undefined) return;
    for(let i=0;i<count();i++) {
      const target=panel(i);
      if (!target || target===origin || !target.getDataList().length || !width(target)) continue;
      const tf:Interval=state.panels[i].interval;
      const edge=bucketStart(right,tf);
      const a=xAt(target,bucketStart(left,tf)),b=xAt(target,edge);
      if (a===undefined || b===undefined) continue;
      if (state.links.range && b>a && end>start) {
        const desired=target.getBarSpace().bar*(end-start)/(b-a)*width(target)/width(origin);
        target.setBarSpace(Math.max(1,Math.min(50,desired)));
      }
      const x=xAt(target,edge);
      if (x!==undefined) target.scrollByDistance(width(target)*end/width(origin)-x);
    }
  }

  return {
    key:(tab:string)=>state.selected===0?tab:tab+':'+state.selected,
    snapshot():{layout?:State} {
      if (switching) return {layout:structuredClone(state)};
      if (state.panels.length===1 && state.mode==='c1' && JSON.stringify(state.links)===JSON.stringify(defaultLinks)) return {};
      storeViews();
      reconcile();
      return {layout:structuredClone(state)};
    },
    restore(view:PanelView & {layout?:State}) {
      clearCrosshair();
      cancelAnimationFrame(frame);
      for (const i of others.keys()) remove(i);
      const {layout,...active}=view;
      state=layout?structuredClone(layout):fresh(active);
      state.panels[state.selected]=active;
      arrange();
      render(state.mode,state.links);
      reconcile();
    },
    refresh() {
      storeViews();
      for(const [i,p] of [...others]) {
        const saved=p.viewport(), page=p.page();
        remove(i);
        create(i,state.panels[i],saved,page);
      }
      reconcile();
    },
    refreshDrawings() {
      for (const p of others.values()) void p.refreshDrawings().catch(()=>{});
    },
    ready:()=>queueAlignment(primary)
  };
}
