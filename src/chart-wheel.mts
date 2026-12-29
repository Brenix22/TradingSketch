import type { AxisRange, Chart, YAxis } from 'klinecharts';

const pricePane = 'candle_pane';
type TouchPoint = {x:number;y:number;pageY:number;isTouch:boolean};
type ChartHit = {widget:{getName():string}|null;pane:unknown};
type TouchRouter = {
  _findWidgetByEvent(e:TouchPoint):ChartHit;
  touchStartEvent(e:TouchPoint):boolean;
  touchMoveEvent(e:TouchPoint):boolean;
  touchEndEvent(e:TouchPoint):boolean;
  touchCancelEvent(e:TouchPoint):boolean;
};

// Keep the initial pane/axis for the entire contact. The built-in axis
// gesture divides by pageY, making lower panes much slower than upper ones.
function bindTouchOrigin(router:TouchRouter) {
  const hit=router._findWidgetByEvent.bind(router);
  const start=router.touchStartEvent.bind(router), move=router.touchMoveEvent.bind(router);
  let origin:ChartHit|undefined, y=0;
  router._findWidgetByEvent=e=>e.isTouch && origin ? origin : hit(e);
  router.touchStartEvent=e=>{
    origin=hit(e);
    y=e.pageY;
    return start(e);
  };
  router.touchMoveEvent=e=>{
    if (origin?.widget?.getName()!=='yAxis') return move(e);
    const ratio=Math.exp(Math.max(-4,Math.min(4,(e.pageY-y)/300)));
    return move({...e,pageY:y*ratio});
  };
  for (const key of ['touchEndEvent','touchCancelEvent'] as const) {
    const finish=router[key].bind(router);
    router[key]=e=>{try { return finish(e); } finally { origin=undefined; }};
  }
}
// KLineChart 10.1.1 uses these runtime methods for manual Y-axis zoom.
type ManualAxis = YAxis & {
  getAutoCalcTickFlag(): boolean;
  setAutoCalcTickFlag(auto: boolean): void;
  setRange(range: AxisRange): void;
};

function indicatorAxes(chart: Chart) {
  const axes = new Map<string, ManualAxis>();
  for (const { paneId } of chart.getIndicators()) {
    if (paneId === pricePane || axes.has(paneId)) continue;
    const axis = chart.getYAxes({ paneId })[0] as ManualAxis | undefined;
    if (axis) axes.set(paneId, axis);
  }
  return axes;
}

// Switching focus exchanges the chart instances. Preserve only manually
// scaled indicators so automatic axes still follow their own visible bars.
export type IndicatorRanges = Record<string, AxisRange>;
export function captureIndicatorRanges(chart: Chart): IndicatorRanges {
  const ranges: IndicatorRanges = {};
  for (const [id, axis] of indicatorAxes(chart)) {
    if (!axis.getAutoCalcTickFlag()) ranges[id] = { ...axis.getRange() };
  }
  return ranges;
}

export function restoreIndicatorRanges(chart: Chart, ranges?: IndicatorRanges) {
  for (const [id, axis] of indicatorAxes(chart)) {
    const range = ranges?.[id];
    if (range) axis.setRange({ ...range });
    else axis.setAutoCalcTickFlag(true);
  }
}

export function interactionBlocked(event: Event): boolean {
  return event.defaultPrevented || Boolean(document.querySelector('dialog[open]')) ||
    Boolean(document.querySelector('#workspace-sidebar[aria-modal="true"]')) ||
    (event.target instanceof Element && Boolean(event.target.closest('input, select, textarea, [contenteditable]')));
}

/** Bind to each plot independently, including panels that do not own keyboard focus. */
export function mountChartWheel(chart: Chart, chartBody: HTMLElement, canNavigate: () => boolean) {
  const scaleTarget = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>('[data-price-scale], [data-indicator-scale]') : null;
  function axisFor(scale: HTMLElement | null): ManualAxis | undefined {
    if (!scale || chart.getDataList().length === 0) return;
    const paneId = scale.dataset.indicatorScale ?? pricePane;
    const axis = chart.getYAxes({ paneId })[0] as ManualAxis | undefined;
    if (axis?.scrollZoomEnabled && typeof axis.setRange === 'function') return axis;
  }
  function zoomAxis(axis: ManualAxis, factor: number) {
    const current = axis.getRange();
    if (!Number.isFinite(current.range) || current.range <= 0) return;
    const center = current.from + current.range / 2;
    const ceiling = 1e6 * Math.max(1, Math.abs(center));
    const floor = 16 * Number.EPSILON * Math.max(1, Math.abs(center));
    const range = Math.min(ceiling, Math.max(floor, current.range * factor));
    const from = center - range / 2;
    const to = center + range / 2;
    const params = { range: current };
    const realFrom = axis.valueToRealValue(from, params);
    const realTo = axis.valueToRealValue(to, params);
    const displayFrom = axis.realValueToDisplayValue(realFrom, params);
    const displayTo = axis.realValueToDisplayValue(realTo, params);
    axis.setRange({ from, to, range, realFrom, realTo, realRange: realTo - realFrom,
      displayFrom, displayTo, displayRange: displayTo - displayFrom });
    chart.resize();
  }

  chartBody.addEventListener('wheel', event => {
    if (web && (interactionBlocked(event) || !canNavigate())) return;
    if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const axis = axisFor(scaleTarget(event.target));
    if (!axis) return;
    const step = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY / 3
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY : event.deltaY / 100;
    event.preventDefault();
    event.stopPropagation();
    zoomAxis(axis,1.12 ** Math.max(-3,Math.min(3,step)));
  }, { capture: true, passive: false });

  // KLineCharts 10.1.1 keeps a one-finger scroll origin and a long-tap timer
  // until the first contact ends. Retire both when our web pinch takes over.
  const web=document.documentElement.hasAttribute('data-web');
  const gestures=(chart as Chart & {_chartEvent?:TouchRouter & {
    stopFlingScroll():void;
    _flingScrollAnimation:unknown;
    _event:{_touchCancelHandler(e:Pick<TouchEvent,'changedTouches'|'timeStamp'|'type'>):void};
  }})._chartEvent;
  let coast:number|undefined;
  let swipe:{start:number;x:number;t:number;velocity:number}|undefined;
  function stopCoast(){
    if(coast!==undefined) cancelAnimationFrame(coast);
    coast=undefined;
    swipe=undefined;
  }
  if(web && gestures){
    bindTouchOrigin(gestures);
    chartBody.addEventListener('touchstart',event=>{
      stopCoast();
      gestures.stopFlingScroll();
      const finger=event.touches[0];
      if(event.touches.length===1 && canNavigate() && !interactionBlocked(event) &&
          chart.getDom(pricePane,'main')?.contains(event.target as Node)){
        swipe={start:finger.clientX,x:finger.clientX,t:event.timeStamp,velocity:0};
      }
    },{capture:true,passive:true});
    chartBody.addEventListener('touchmove',event=>{
      if(!swipe || event.touches.length!==1) return;
      const x=event.touches[0].clientX,dt=event.timeStamp-swipe.t;
      if(dt<=0) return;
      swipe.velocity=dt>90 ? 0 : .35*swipe.velocity+.65*(x-swipe.x)/dt;
      swipe.x=x;
      swipe.t=event.timeStamp;
    },{capture:true,passive:true});
    const nativeEnd=gestures.touchEndEvent.bind(gestures);
    gestures.touchEndEvent=event=>{
      const last=swipe;
      swipe=undefined;
      const result=nativeEnd(event);
      // Only replace an actual library fling, never a drawing drag or a tap.
      if(!last || !gestures._flingScrollAnimation) return result;
      gestures.stopFlingScroll();
      const started=performance.now();
      const limit=Math.min(Math.abs(last.x-last.start)*.75,chartBody.clientWidth*.22);
      const travel=started-last.t>55 ? 0 : Math.max(-limit,Math.min(limit,last.velocity*55));
      let previous=0;
      function step(now:number){
        coast=undefined;
        if(!chartBody.isConnected || !canNavigate()) return;
        const progress=Math.min(1,Math.max(0,(now-started)/170));
        const next=travel*(1-(1-progress)**3);
        chart.scrollByDistance(next-previous);
        previous=next;
        if(progress<1) coast=requestAnimationFrame(step);
      }
      if(Math.abs(travel)>=2) coast=requestAnimationFrame(step);
      return result;
    };
    chartBody.addEventListener('touchcancel',stopCoast,true);
    chartBody.addEventListener('pointerdown',stopCoast,true);
  }
  function takePinch(event:TouchEvent){
    if(!gestures?._event?._touchCancelHandler) return;
    gestures._event._touchCancelHandler({changedTouches:event.touches,type:'touchcancel',timeStamp:event.timeStamp});
    event.stopPropagation();
  }
  // Keep the most recent finger distance, relative to the last painted frame.
  let frame:number|undefined;
  let pendingSpan:number|undefined;
  function paintPinch(){
    frame=undefined;
    const span=pendingSpan;
    pendingSpan=undefined;
    if(span===undefined || !chartBody.isConnected || !canNavigate()) return;
    if(plotPinch){
      if(span!==plotPinch.span) chart.zoomAtCoordinate(span/plotPinch.span,{x:plotPinch.x,y:plotPinch.y});
      const dx=plotPinch.nextX-plotPinch.x;
      if(dx) chart.scrollByDistance(dx);
      plotPinch.x=plotPinch.nextX;
      plotPinch.span=span;
    }else if(pinch && span!==pinch.span){
      zoomAxis(pinch.axis,pinch.span/span);
      pinch.span=span;
    }
  }
  function queuePinch(span:number){
    pendingSpan=span;
    frame??=requestAnimationFrame(paintPinch);
  }
  function endPinch(commit:boolean){
    if(frame!==undefined) cancelAnimationFrame(frame);
    if(commit) paintPinch();
    frame=pendingSpan=undefined;
    plotPinch=pinch=undefined;
  }
  let plotPinch:{span:number; x:number; y:number; nextX:number; left:number}|undefined;
  const distance=(t:TouchList)=>Math.max(28,Math.hypot(t[1].clientX-t[0].clientX,t[1].clientY-t[0].clientY));
  let pinch: { axis: ManualAxis; span: number } | undefined;
  const verticalSpan = (touches: TouchList) => Math.abs(touches[0].clientY - touches[1].clientY);
  chartBody.addEventListener('touchstart', event => {
    if(web && event.touches.length>2) endPinch(false);
    if (event.touches.length !== 2 || !canNavigate() || interactionBlocked(event)) return;
    const [a,b]=Array.from(event.touches);
    if(!chartBody.contains(a.target as Node)||!chartBody.contains(b.target as Node)) return;
    const scale = scaleTarget(event.touches[0].target);
    if (!scale || scale !== scaleTarget(b.target)) {
      if(web){
        const rect=(chart.getDom(pricePane,'main')??chartBody).getBoundingClientRect();
        takePinch(event);
        const x=(a.clientX+b.clientX)/2-rect.left;
        plotPinch={span:distance(event.touches),x,nextX:x,left:rect.left,y:(a.clientY+b.clientY)/2-rect.top};
      }
      return;
    }
    const axis = axisFor(scale);
    if(web && axis) takePinch(event);
    if (axis) pinch = { axis, span: Math.max(12,verticalSpan(event.touches)) };
  }, { capture: true, passive: true });
  chartBody.addEventListener('touchmove', event => {
    if(plotPinch && event.touches.length===2){
      if(event.cancelable) event.preventDefault();
      event.stopPropagation();
      plotPinch.nextX=(event.touches[0].clientX+event.touches[1].clientX)/2-plotPinch.left;
      queuePinch(distance(event.touches));
      return;
    }
    if (!pinch) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.touches.length !== 2) return;
    const span = Math.max(12,verticalSpan(event.touches));
    if(web){queuePinch(span);return;}
    zoomAxis(pinch.axis,pinch.span / span);
    pinch.span = span;
  }, { capture: true, passive: false });
  chartBody.addEventListener('touchend', event => {
    if (event.touches.length<2) endPinch(true);
  }, true);
  chartBody.addEventListener('touchcancel', () => endPinch(false), true);
  chartBody.addEventListener('wheel', event => {
    const horizontal=web && Math.abs(event.deltaX)>Math.abs(event.deltaY);
    const pinchZoom=web && event.ctrlKey && event.deltaMode===WheelEvent.DOM_DELTA_PIXEL;
    if (!(event.shiftKey || horizontal || pinchZoom) || (event.ctrlKey && !pinchZoom) ||
        event.altKey || event.metaKey || !canNavigate() || interactionBlocked(event)) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const panes=[pricePane,'volume','x_axis_pane'];
    if (web) panes.push(...chart.getIndicators().map(item=>item.paneId));
    const plot=panes.map(pane=>chart.getDom(pane,'main')).find(el=>el?.contains(target));
    if (!plot) return;
    if (web) stopCoast();
    if (pinchZoom) {
      event.preventDefault();
      event.stopPropagation();
      const bounds=plot.getBoundingClientRect();
      chart.zoomAtCoordinate(Math.exp(-Math.max(-24,Math.min(24,event.deltaY))*.01),
        {x:event.clientX-bounds.left,y:event.clientY-bounds.top});
      return;
    }
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 32 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? chartBody.clientWidth : 1;
    event.preventDefault();
    event.stopPropagation();
    chart.scrollByDistance(-delta * unit);
  }, { capture: true, passive: false });
}
