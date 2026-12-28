import type { AxisRange, Chart, YAxis } from 'klinecharts';

const pricePane = 'candle_pane';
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
    if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    const axis = axisFor(scaleTarget(event.target));
    if (!axis) return;
    const step = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY / 3
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY : event.deltaY / 100;
    event.preventDefault();
    event.stopPropagation();
    zoomAxis(axis,1.12 ** Math.max(-3,Math.min(3,step)));
  }, { capture: true, passive: false });

  // KLineChart rejects pinch if the first finger has already moved. Own the
  // two-finger move on web, leaving single-finger drag and touchend to the chart.
  const web=document.documentElement.hasAttribute('data-web');
  let plotPinch:{span:number; x:number; y:number}|undefined;
  const distance=(t:TouchList)=>Math.max(8,Math.hypot(t[1].clientX-t[0].clientX,t[1].clientY-t[0].clientY));
  let pinch: { axis: ManualAxis; span: number } | undefined;
  const verticalSpan = (touches: TouchList) => Math.abs(touches[0].clientY - touches[1].clientY);
  chartBody.addEventListener('touchstart', event => {
    if (event.touches.length !== 2 || !canNavigate() || interactionBlocked(event)) return;
    const [a,b]=Array.from(event.touches);
    if(!chartBody.contains(a.target as Node)||!chartBody.contains(b.target as Node)) return;
    const scale = scaleTarget(event.touches[0].target);
    if (!scale || scale !== scaleTarget(b.target)) {
      if(web){
        const rect=(chart.getDom(pricePane,'main')??chartBody).getBoundingClientRect();
        plotPinch={span:distance(event.touches),x:Math.max(0,Math.min(rect.width,(a.clientX+b.clientX)/2-rect.left)),y:(a.clientY+b.clientY)/2-rect.top};
      }
      return;
    }
    const axis = axisFor(scale);
    if (axis) pinch = { axis, span: Math.max(12,verticalSpan(event.touches)) };
  }, { capture: true, passive: true });
  chartBody.addEventListener('touchmove', event => {
    if(plotPinch && event.touches.length===2){
      if(event.cancelable) event.preventDefault();
      event.stopPropagation();
      const span=distance(event.touches);
      if(canNavigate() && span!==plotPinch.span)
        chart.zoomAtCoordinate(span/plotPinch.span,{x:plotPinch.x,y:plotPinch.y});
      plotPinch.span=span;
      return;
    }
    if (!pinch) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.touches.length !== 2) return;
    const span = Math.max(12,verticalSpan(event.touches));
    zoomAxis(pinch.axis,pinch.span / span);
    pinch.span = span;
  }, { capture: true, passive: false });
  chartBody.addEventListener('touchend', event => {
    if (event.touches.length<2) {pinch=undefined;plotPinch=undefined;}
  }, true);
  chartBody.addEventListener('touchcancel', () => { pinch = undefined; plotPinch=undefined; }, true);
  chartBody.addEventListener('wheel', event => {
    if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || !canNavigate() || interactionBlocked(event)) return;
    const target = event.target;
    if (!(target instanceof Element) || !['candle_pane', 'volume', 'x_axis_pane'].some(pane => chart.getDom(pane, 'main')?.contains(target))) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 32 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? chartBody.clientWidth : 1;
    event.preventDefault();
    event.stopPropagation();
    chart.scrollByDistance(-delta * unit);
  }, { capture: true, passive: false });
}
