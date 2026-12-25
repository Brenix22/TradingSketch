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
  function zoomVerticalScale(event: WheelEvent): void {
    if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    if (!(event.target instanceof Element)) return;
    const scale = event.target.closest<HTMLElement>('[data-price-scale], [data-indicator-scale]');
    if (!scale || chart.getDataList().length === 0) return;
    const paneId = scale.dataset.indicatorScale ?? pricePane;
    const axis = chart.getYAxes({ paneId })[0] as ManualAxis | undefined;
    if (!axis?.scrollZoomEnabled || typeof axis.setRange !== 'function') return;
    const current = axis.getRange();
    if (!Number.isFinite(current.range) || current.range <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY / 3
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY : event.deltaY / 100;
    // A positive delta widens the vertical range, so the plotted values appear smaller.
    const factor = 1.12 ** Math.max(-3, Math.min(3, step));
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

  chartBody.addEventListener('wheel', zoomVerticalScale, { capture: true, passive: false });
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
