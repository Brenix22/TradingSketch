import { SOURCE_LABELS } from './localized-market.mts';
import {mountPaneControls} from './pane-controls.mts';
import {chartRequests,spotPolling} from './chart-requests.ts';
import { captureIndicatorRanges, mountChartWheel, restoreIndicatorRanges, type IndicatorRanges } from './chart-wheel.mts';
import { appLocale, translate as uiText } from './i18n.ts';
import { init, dispose, type Chart, type Crosshair, type KLineData, type Period, type YAxis, type AxisRange } from 'klinecharts';
import { type ChartAppearance } from './appearance.mts';
import { intervalLabel, setSeriesStyle } from './chart-controls.mts';
import type { PanelView } from './chart-tabs.mts';
import { indicatorConfig, separatePanes, fitIndicators, alignIndicatorAxis } from './indicators.mts';
import { visibleOnInterval } from './drawing-settings.ts';
import { alignLastPrice, candleCountdown, setPriceBadge } from './last-price.mts';
import { isSpotSource, shiftBucket, type Instrument, type MarketDataApi, type DrawingStoreApi, type Page, type Interval } from './model.ts';
import { readLayout } from './object-tree.mts';
import type { ChartDrawings } from './drawings.mts';

export type Viewport = { zoom:number; anchor:number; rightInset:number; following:boolean; priceRange?:AxisRange; axisWidth?:number; indicatorRanges?:IndicatorRanges };
type Axis = YAxis & { getAutoCalcTickFlag():boolean; setRange(range:AxisRange):void };
const paneId = 'candle_pane';
export const ticker = (view:PanelView):Instrument => `${view.source}:${view.symbol}`;
export const caption = (view:PanelView) => [view.symbol,intervalLabel(view.interval),SOURCE_LABELS[view.source]].join(' · ');
export const sameMarket = (a:PanelView,b:PanelView) => ticker(a)===ticker(b) && a.interval===b.interval;
export type PanelOptions = {
  mirrorAlerts:(chart:Chart,element:HTMLElement,instrument:Instrument)=>()=>void;
  primary:Chart; content:HTMLElement; api:MarketDataApi & Pick<DrawingStoreApi, 'drawings'>; settings:()=>ChartAppearance;
  periods:Record<Interval,Period>; precision:(view:PanelView)=>number;
  persist:()=>void;
  nextId:()=>number; drawings:ChartDrawings; onReady:()=>void;
};

export function mountPanel(options:PanelOptions, index:number, element:HTMLElement, view:PanelView,
  saved?:Viewport, seed?:Page) {
  const { primary, api, drawings } = options;
  const loads=chartRequests(api,index+1);
  const instrument=ticker(view);
  const request={instrument,interval:view.interval};
  const streamed=view.source==='binance'||(api.streamsSpot && isSpotSource(view.source));
  const remote=streamed || isSpotSource(view.source);
  let liveError=false, closed=false, more=true, ready=false;
  let disconnect=()=>{};
  const plot=document.createElement('div');
  plot.className='panel-plot';
  const heading=document.createElement('div');
  heading.className='panel-caption';
  heading.textContent=caption(view);
  const legend=document.createElement('div');
  legend.className='chart-legend';
  const status=document.createElement('div');
  status.className='panel-wait';
  status.textContent=uiText('Загрузка свечей');
  element.replaceChildren(plot,heading,legend,status);
  element.setAttribute('aria-label',caption(view));
  const digits=options.precision(view);
  const format=new Intl.NumberFormat(appLocale,{minimumFractionDigits:digits,maximumFractionDigits:digits});
  const settings=options.settings();
  const chart=init(plot,{locale:appLocale,timezone:settings.timezone,zoomAnchor:'cursor',
    thousandsSeparator:primary.getThousandsSeparator(),
    formatter:{...primary.getFormatter(), formatExtendText:({data})=>remote && !liveError
      ? candleCountdown(data.timestamp,shiftBucket(data.timestamp,view.interval)-data.timestamp,Date.now()) : ''}
  })!;
  const axis=()=>chart.getYAxes({paneId})[0] as Axis|undefined;
  alignLastPrice(chart);
  const styles=primary.getStyles();
  chart.setStyles({...styles,yAxis:{...styles.yAxis,size:saved?.axisWidth??'auto'}});
  if (saved?.axisWidth) {
    let pinned=true;
    const release=()=>{
      if (pinned) { pinned=false; chart.setStyles({yAxis:{size:'auto'}}); }
    };
    plot.addEventListener('pointerdown',release,{once:true,capture:true});
    plot.addEventListener('wheel',release,{once:true,capture:true,passive:true});
  }
  chart.setStyles({candle:{priceMark:{last:{show:true}}}});
  setSeriesStyle(chart,view.type);
  chart.overrideYAxis({paneId, position:'right',scrollZoomEnabled:true,
    gap:{top:settings.marginTop/100,bottom:settings.marginBottom/100}});
  const priceScale=chart.getDom(paneId,'yAxis');
  if (priceScale) {
    priceScale.dataset.priceScale='right';
    priceScale.addEventListener('dblclick',()=>chart.overrideYAxis({paneId}));
  }
  mountChartWheel(chart,plot,()=>ready);
  chart.setOffsetRightDistance(75);
  chart.setBarSpace(saved?.zoom ?? view.zoom);
  element.style.background=options.content.style.background;
  element.style.color=legend.style.color=settings.scaleColor;
  legend.hidden=!settings.ohlc;
  for (const indicator of view.indicators) {
    const config=indicatorConfig(indicator,view.interval);
    if(chart.createIndicator(config,true)===null)continue;
    if(config.paneId!==paneId)chart.setPaneOptions({id:config.paneId,height:104,minHeight:2});
    alignIndicatorAxis(chart,indicator,settings.reverseIndicatorScale);
  }
  const panes=mountPaneControls(chart,element,()=>separatePanes(view.indicators),item=>{
    chart.removeIndicator({id:item.id});
    view.indicators=view.indicators.filter(v=>v.id!==item.id);
    fitIndicators(chart,view.indicators,plot.clientHeight);
    panes.refresh();
    options.persist();
  },options.persist);
  fitIndicators(chart,view.indicators,plot.clientHeight);
  panes.refresh();
  let hovered:KLineData|undefined;
  let lastLegend:KLineData|undefined;
  function show(bar=hovered ?? chart.getDataList().at(-1)) {
    if (!bar || !settings.ohlc) return;
    const {open,high,low,close}=bar;
    if(lastLegend&&open===lastLegend.open&&high===lastLegend.high&&low===lastLegend.low&&close===lastLegend.close)return;
    lastLegend={open,high,low,close,timestamp:bar.timestamp};
    legend.textContent=uiText('ОТКР ')+format.format(open)+uiText('  МАКС ')+format.format(high)+uiText('  МИН ')+format.format(low)+uiText('  ЗАКР ')+format.format(close);
  }
  function offline(flag:boolean) {
    liveError=flag;
    heading.textContent=caption(view)+(flag?uiText(' · Нет связи'):'');
  }
  chart.subscribeAction('onCrosshairChange', event=>{
    const cursor=event as Crosshair|null;
    const position=cursor?.x===undefined||cursor.kLineData ? undefined : chart.convertFromPixel([{x:cursor.x}],{paneId});
    const index=(Array.isArray(position)?position[0]:position)?.dataIndex;
    hovered=cursor?.kLineData ?? chart.getDataList()[index??-1];
    show();
  });
  plot.addEventListener('pointerleave',()=>{hovered=undefined; show();});
  const xAt=(timestamp:number)=>(chart.convertToPixel({timestamp},{paneId}) as {x?:number}).x;
  function viewport():Viewport|undefined {
    if (!ready) return;
    const bars=chart.getDataList();
    const {to}=chart.getVisibleRange();
    const anchor=bars[Math.min(to,bars.length)-1]?.timestamp;
    const width=chart.getSize(paneId,'main')?.width;
    if (anchor===undefined || !width) return;
    const x=xAt(anchor);
    if (x===undefined) return;
    return {anchor,zoom:chart.getBarSpace().bar,rightInset:width-x,following:to>=bars.length,
      indicatorRanges:captureIndicatorRanges(chart),
      axisWidth:to<bars.length?chart.getSize(paneId,'yAxis')?.width:undefined,
      priceRange:axis()?.getAutoCalcTickFlag()===false?{...axis()!.getRange()}:undefined};
  }
  let revision=0;
  async function refreshDrawings() {
    const token=++revision;
    const rows=await api.drawings(instrument);
    if (closed || token!==revision) return;
    const layout=readLayout(instrument);
    chart.removeOverlay({groupId:'analogue-drawings'});
    if (drawings.areDrawingsHidden) return;
    const hiddenFolders=new Set(layout.folders.filter(folder=>folder.hidden).map(folder=>folder.id));
    for (const item of rows) {
      if (item.hidden || !visibleOnInterval(item.style?.intervals,view.interval) ||
          hiddenFolders.has(layout.parent[item.id])) continue;
      chart.createOverlay(drawings.panelOverlay(item,instrument,view.interval));
    }
  }
  chart.setDataLoader({
    async getBars({type,timestamp,callback}) {
      if (type==='backward') { callback([]); return; }
      try {
        const page=type==='init' && seed ? seed : await loads.load({...request,before:timestamp??undefined},()=>{if(!closed) offline(true);});
        if (closed) return;
        more=page.more;
        callback(page.bars,{forward:more,backward:false});
        if (type!=='init') return;
        seed=undefined;
        ready=!!page.bars.length;
        status.textContent=ready?'':uiText('Нет свечей');
        offline(!!page.error);
        if (ready && saved) {
          restoreIndicatorRanges(chart,saved.indicatorRanges);
          if (saved.priceRange) axis()?.setRange(saved.priceRange);
          const anchor=saved.following?page.bars.at(-1)!.timestamp:saved.anchor;
          const x=xAt(anchor), width=chart.getSize(paneId,'main')?.width;
          if (width && x!==undefined && anchor>=page.bars[0].timestamp) chart.scrollByDistance(width-saved.rightInset-x);
          chart.resize();
        }
        show();
        setPriceBadge(chart,instrument,page.bars.at(-1));
        void refreshDrawings().catch(()=>{if(!closed) status.textContent=uiText('Не удалось загрузить рисунки');});
        if (ready) options.onReady();
      } catch {
        if (closed) return;
        if (type==='init') status.textContent=uiText('Не удалось загрузить свечи');
        callback([]);
      }
    },
    subscribeBar({callback}) {
      if (!remote || closed) return;
      disconnect();
      let active=true;
      const push=(bars:KLineData[])=>{
        if (!active || closed) return;
        offline(false);
        for (const bar of bars) {
          if (bar.timestamp >= (chart.getDataList().at(-1)?.timestamp ?? 0)) callback(bar);
        }
        if (bars.length) { ready=true; status.textContent=''; }
        setPriceBadge(chart,instrument,chart.getDataList().at(-1));
        show();
      };
      if (streamed) {
        const id=options.nextId();
        const off=api.onLive(event=>{
          if (!active || closed || event.id!==id) return;
          if ('state' in event) offline(event.state==='reconnecting');
          else push([...event.history,event.current]);
        });
        void api.startLive(id,request,chart.getDataList().at(-1)?.timestamp,index+1)
          .catch(()=>{ if (active && !closed) offline(true); });
        disconnect=()=>{ active=false; off(); void api.stopLive(id).catch(()=>{}); };
      } else {
        const polling=spotPolling(async()=>push(await api.refresh(request,index+1)),()=>{if(active && !closed) offline(true);},liveError);
        disconnect=()=>{active=false; polling.stop();};
      }
    },
    unsubscribeBar() { disconnect(); disconnect=()=>{}; }
  });
  chart.setSymbol({ticker:instrument,pricePrecision:digits,volumePrecision:0});
  chart.setPeriod(options.periods[view.interval]);
  const clearAlerts=options.mirrorAlerts(chart,plot,instrument);
  const resize=new ResizeObserver(()=>{ if(!closed){fitIndicators(chart,view.indicators,plot.clientHeight);chart.resize();} });
  resize.observe(plot);
  return { chart,view,element,viewport,refreshDrawings,
    highlight(bar?:KLineData) { hovered=bar; show(); },
    page:():Page|undefined=>ready && !liveError?{bars:chart.getDataList().slice() as Page['bars'],more}:undefined,
    dispose() {
      closed=true; loads.cancel(); clearAlerts();resize.disconnect(); disconnect(); disconnect=()=>{};
      panes.dispose();dispose(chart); element.remove();
    }
  };
}
