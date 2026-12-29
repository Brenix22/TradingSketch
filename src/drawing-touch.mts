import type { Chart, Coordinate } from 'klinecharts';
import type { ChartDrawings } from './drawings.mts';
import { pricePane, pricePlotOffset } from './drawing-magnet.mts';
import { zoneGrips } from './drawing-tools.ts';
import { isFreehand } from './model.ts';

type Finger = Coordinate & { pageX:number; pageY:number };
type Handler = (event:Finger) => boolean;
// KLineCharts 10.1.1 uses the same mouseDown hit test for touch and mouse.
// Adapt only the touch callbacks, keeping native pan, tap, magnet and drawing saves.
type TouchChart = Chart & {
  _chartEvent: {
    touchStartEvent:Handler; touchMoveEvent:Handler; touchEndEvent:Handler;
    touchCancelEvent:Handler; longTapEvent:Handler; stopFlingScroll():void;
  };
  getChartStore(): {
    getPressedOverlayInfo():{overlay:{id:string}|null};
    setPressedOverlayInfo(info:{overlay:{id:string};paneId:string;figureType:'point';figureIndex:number;
      figure:{type:'circle';key:string;attrs:object}}):void;
  };
};

function shift(e:Finger,dx:number,dy:number):Finger {
  return {...e,x:e.x+dx,y:e.y+dy,pageX:e.pageX+dx,pageY:e.pageY+dy};
}

function nearHandle(drawings:ChartDrawings, at:Coordinate) {
  const item=drawings.selection;
  if (!item || item.kind==='note' || isFreehand(item.kind) || drawings.isLocked(item)) return;
  const points=drawings.drawingPixels(item);
  if (!Array.isArray(points)) return;
  let best=16, offset:(Coordinate & {index?:number})|undefined;
  function consider(x?:number,y?:number,index?:number) {
    if (x===undefined || y===undefined) return;
    const distance=Math.hypot(x-at.x,y-at.y);
    if (distance<best) { best=distance; offset={x:x-at.x,y:y-at.y,index}; }
  }
  if (item.kind==='zone' && points.length===2) {
    const [a,b]=points;
    const xs=[a.x,b.x,(a.x!+b.x!)/2], ys=[a.y,b.y,(a.y!+b.y!)/2];
    for (const [x,y] of zoneGrips) consider(xs[x],ys[y]);
  } else points.forEach((point,index)=>consider(point.x,point.y,index));
  return offset;
}

export function installDrawingTouch(chart:Chart, drawings:ChartDrawings, browsing:()=>boolean) {
  const runtime=chart as TouchChart, events=runtime._chartEvent;
  if (!events?.touchStartEvent || !runtime.getChartStore) return;
  const start=events.touchStartEvent.bind(events), move=events.touchMoveEvent.bind(events);
  const end=events.touchEndEvent.bind(events), cancel=events.touchCancelEvent.bind(events);
  const hold=events.longTapEvent.bind(events);
  let drag: { offset:Coordinate; left:number; top:number; width:number; height:number }|undefined;
  events.touchStartEvent=e=>{
    drag=undefined;
    const at=browsing() && pricePlotOffset(chart,e);
    const size=chart.getSize(pricePane,'main');
    if (!at || !size) return start(e);
    events.stopFlingScroll();
    const selected=drawings.selection?.id;
    const handle=nearHandle(drawings,at);
    const offset=handle ?? {x:0,y:0};
    // Lock just for the press hit test. A subsequent tap still selects the drawing.
    const idle=chart.getOverlays({groupId:'analogue-drawings'}).filter(o=>!o.lock && o.id!==selected);
    for (const item of idle) item.lock=true;
    try {
      const result=start(shift(e,offset.x,offset.y));
      const store=runtime.getChartStore();
      const pressed=store.getPressedOverlayInfo().overlay;
      if (selected && pressed?.id===selected) {
        // A figure placed by tapping is selected by the app before the library
        // has a click selection. Its visible anchor can otherwise drag the body.
        if (handle?.index!==undefined) {
          store.setPressedOverlayInfo({overlay:pressed,paneId:pricePane,figureType:'point',
            figureIndex:handle.index,figure:{type:'circle',key:'point_'+handle.index,attrs:{}}});
        }
        drag={offset,left:e.x-at.x,top:e.y-at.y,width:size.width,height:size.height};
      }
      return result;
    } finally { for (const item of idle) item.lock=false; }
  };
  // The library sends mouseUp to the pane under the finger. Keep it on the
  // original plot even when the finger ends over the price scale or RSI.
  function captured(e:Finger) {
    if (!drag) return e;
    const {left,top,width,height,offset}=drag;
    const x=Math.max(left+1,Math.min(left+width-1,e.x+offset.x));
    const y=Math.max(top+1,Math.min(top+height-1,e.y+offset.y));
    return shift(e,x-e.x,y-e.y);
  }
  events.touchMoveEvent=e=>move(captured(e));
  events.longTapEvent=e=>drag ? true : hold(e);
  function finish(e:Finger,handler:Handler) {
    const point=captured(e);
    drag=undefined;
    return handler(point);
  }
  events.touchEndEvent=e=>finish(e,end);
  events.touchCancelEvent=e=>finish(e,cancel);
}
