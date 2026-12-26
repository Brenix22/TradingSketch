import { translate as uiText } from './i18n.ts';
import {overDrawing} from './drawing-hits.mts';
import type { Chart } from 'klinecharts';
import { conditions, type PriceAlert } from './alerts.ts';
import { alertIcon, priceText, symbolOf } from './alert-panel.mts';

export function alertLines(chart:Chart,host:HTMLElement,edit:(a:PriceAlert)=>void,
  move:(a:PriceAlert,price:number)=>Promise<void>, remove:(a:PriceAlert)=>void, passive=false) {
  const layer=document.createElement('div');
  layer.className='alert-layer';
  host.after(layer);
  const scope=new AbortController();
  const {signal}=scope;
  if(passive)layer.inert=true;
  const paneId='candle_pane';
  let selected='',frame=0;
  let dragging:HTMLButtonElement|undefined;
  let preview:number|undefined;
  let deferred:PriceAlert[]|undefined;
  const lines=new Map<HTMLButtonElement,PriceAlert>();
  const plot=()=>chart.getDom(paneId,'main')?.getBoundingClientRect();
  const select=(id:string)=>{
    selected=id;
    for (const [node,a] of lines) node.setAttribute('aria-pressed',String(a.id===id));
  };
  host.addEventListener('pointerdown',()=>select(''),{signal});
  let pointer: {x:number;y:number;buttons:number}|undefined;
  function priority(rect:DOMRect){
    if(!pointer||dragging)return;
    const x=pointer.x-rect.left,y=pointer.y-rect.top;
    const inside=x>=0&&x<rect.width&&y>=0&&y<rect.height;
    let blocked=false;
    if(inside)for(const node of lines.keys()){
      if(node.hidden||Math.abs(y-parseFloat(node.parentElement!.style.top))>14)continue;
      blocked=pointer.buttons!==0||overDrawing(chart,{x,y});
      break;
    }
    layer.classList.toggle('pass-through',blocked);
  }
  function track(ev:PointerEvent){
    if(!lines.size||!ev.isPrimary)return;
    pointer={x:ev.clientX,y:ev.clientY,buttons:ev.buttons};
    const rect=plot();if(rect)priority(rect);
  }
  if(!passive)for(const event of ['pointermove','pointerup','pointercancel'] as const)
    document.addEventListener(event,track,{capture:true,signal});
  function layout() {
    const rect=plot();
    if (!rect||!lines.size) return;
    const outer=host.getBoundingClientRect();
    const left=rect.left-outer.left+'px';
    const paneTop=rect.top-outer.top+'px',height=rect.height+'px';
    if(layer.style.top!==paneTop)layer.style.top=paneTop;
    if(layer.style.height!==height)layer.style.height=height;
    if(layer.style.left!==left)layer.style.left=left;
    const axisWidth=(outer.right-rect.right)+'px';
    if(layer.style.getPropertyValue('--alert-axis')!==axisWidth) layer.style.setProperty('--alert-axis',axisWidth);
    const positions=chart.convertToPixel(Array.from(lines,([node,a])=>({value:node===dragging?preview??a.price:a.price})),{paneId});
    let i=0;
    for (const [node,a] of lines) {
      const y=(Array.isArray(positions)?positions[i++]:positions)?.y;
      const hidden=!rect.height||chart.getSymbol()?.ticker!==a.instrument||y===undefined||!Number.isFinite(y)||y<0||y>=rect.height||host.classList.contains('loading');
      if(node.hidden!==hidden)node.hidden=hidden;
      if (!hidden && y!==undefined) {
        const top=y+'px';
        if (node.parentElement!.style.top!==top) node.parentElement!.style.top=top;
        const shift=Math.max(13,Math.min(rect.height-13,y))-y+'px';
        if(node.parentElement!.style.getPropertyValue('--alert-shift')!==shift)
          node.parentElement!.style.setProperty('--alert-shift',shift);
      }
    }
    priority(rect);
  }
  // The axis can also move on a live tick, price range restore or an autoscale.
  // Rounded pixels from a single alert miss small range changes on distant levels.
  let axisFrame=0,from=NaN,to=NaN;
  function watchAxis(){
    axisFrame=0;
    if(!lines.size)return;
    const axis=chart.getYAxes({paneId})[0];
    if(axis&&chart.getDataList().length){
      const range=axis.getRange();
      if(from!==range.realFrom||to!==range.realTo){
        from=range.realFrom;to=range.realTo;
        layout();
      }
    }
    axisFrame=requestAnimationFrame(watchAxis);
  }
  function schedule() {
    if(lines.size&&!frame)frame=requestAnimationFrame(()=>{frame=0;layout();});
  }
  const actions=['onZoom','onScroll','onVisibleRangeChange','onPaneDrag'] as const;
  for(const action of actions)chart.subscribeAction(action,schedule);
  const resize=new ResizeObserver(schedule),mutation=new MutationObserver(schedule);
  resize.observe(host);
  const candle=chart.getDom(paneId);
  if(candle)mutation.observe(candle,{attributes:true,attributeFilter:['style']});
  mutation.observe(host,{attributes:true,attributeFilter:['class']});
  const main=chart.getDom(paneId,'main');
  if(main)resize.observe(main);
  // KLineChart listens inside the host. Forward through the actual plot so
  // normal zoom, Shift+wheel and the view history all see the same event.
  layer.addEventListener('wheel',ev=>{
    const target=chart.getDom(paneId,'main');
    if(!target)return;
    ev.preventDefault();
    ev.stopPropagation();
    const wheel=new WheelEvent('wheel',{
      bubbles:true,cancelable:true,clientX:ev.clientX,clientY:ev.clientY,
      deltaX:ev.deltaX,deltaY:ev.deltaY,deltaMode:ev.deltaMode,
      shiftKey:ev.shiftKey,ctrlKey:ev.ctrlKey,altKey:ev.altKey,metaKey:ev.metaKey
    });
    if(!target.dispatchEvent(wheel))return;
    // KLineChart 10.1 detaches its wheel listener on mouseleave (including
    // entering our sibling layer). Mirror its step only if nobody consumed it.
    if(Math.abs(ev.deltaX)>Math.abs(ev.deltaY)){
      chart.scrollByDistance(-ev.deltaX);
    }else if(ev.deltaY){
      const unit=ev.deltaMode===1?32:ev.deltaMode===2?120:1;
      const step=Math.max(-1,Math.min(1,-ev.deltaY*unit/100));
      const rect=target.getBoundingClientRect();
      chart.zoomAtCoordinate(1+step/10,{x:ev.clientX-rect.left,y:ev.clientY-rect.top});
    }
  },{passive:false,signal});
  host.addEventListener('wheel',schedule,{capture:true,passive:true,signal});
  function dispose(){
    scope.abort();cancelAnimationFrame(axisFrame);resize.disconnect();mutation.disconnect();cancelAnimationFrame(frame);
    for(const action of actions)chart.unsubscribeAction(action,schedule);
    lines.clear();layer.remove();
  }
  let signature='';
  function render(rows:PriceAlert[]) {
    if (dragging) {deferred=rows;return;}
    const key=JSON.stringify(rows.map(a=>[a.id,a.instrument,a.price,a.condition,a.name,a.armed]));
    if(signature===key){schedule();return;}
    signature=key;lines.clear();
    layer.replaceChildren();
    for (const a of rows) {
      const group=document.createElement('div');
      group.className='alert-track';
      const node=document.createElement('button');
      node.hidden=true;
      node.type='button';node.tabIndex=passive?-1:0;
      node.className='alert-level';
      const prefix=symbolOf(a.instrument)+' '+conditions[a.condition]+' ';
      node.setAttribute('aria-label',prefix+priceText(a.price));
      const label=document.createElement('span');
      const info=document.createElement('div');
      info.className='alert-caption';
      const text=document.createElement('b');
      const trash=document.createElement('button');
      trash.type='button';
      trash.setAttribute('aria-label',uiText('Удалить оповещение'));
      trash.innerHTML=alertIcon('delete');
      trash.onclick=()=>remove(a);
      info.append(text,trash);
      group.append(node,info);
      node.append(label);
      function display(value:number) {
        label.textContent=priceText(value);
        text.textContent=prefix+label.textContent;
      }
      display(a.price);
      node.oncontextmenu=e=>{e.preventDefault();select(a.id);edit(a);};
      node.ondblclick=()=>edit(a);
      node.onclick=e=>{if (!e.detail) edit(a);};
      node.onpointerdown=e=>{
        if (e.button!==0||dragging) return;
        select(a.id);
        dragging=node;
        node.classList.add('moving');
        node.setPointerCapture(e.pointerId);
        let price=a.price;const offset=e.clientY-group.getBoundingClientRect().top;
        let lastY=e.clientY;
        node.onpointermove=ev=>{
          if(ev.pointerId!==e.pointerId||ev.clientY===lastY)return;
          lastY=ev.clientY;
          const rect=plot();
          if(!rect)return;
          const y=Math.min(rect.height,Math.max(0,ev.clientY-offset-rect.top));
          const points=chart.convertFromPixel([{x:1,y}],{paneId});
          const point=Array.isArray(points)?points[0]:points;
          if (point?.value===undefined||!Number.isFinite(point.value)) return;
          const rounded=Math.abs(ev.clientY-e.clientY)<2?a.price:Number(point.value.toFixed(chart.getSymbol()?.pricePrecision??8));
          if(rounded<=0)return;
          preview=price=rounded;
          display(price);
          layout();
        };
        node.onlostpointercapture=()=>{
          dragging=undefined;
          preview=undefined;
          node.onpointermove=null;
          node.onlostpointercapture=null;
          node.classList.remove('moving');
          display(price);
          if(deferred){const latest=deferred;deferred=undefined;render(latest);}
          if (price!==a.price){
            if(lines.has(node)){lines.set(node,{...a,price});layout();}
            void move(a,price).finally(()=>{if(lines.has(node)){lines.set(node,a);display(a.price);schedule();}});
          }else schedule();
        };
        node.onpointercancel=()=>{price=a.price;};
      };
      lines.set(node,a);
      layer.append(group);
    }
    select(selected);
    if(lines.size&&!axisFrame)axisFrame=requestAnimationFrame(watchAxis);
    layout();schedule();
  }
  return {render,select,dispose};
}
