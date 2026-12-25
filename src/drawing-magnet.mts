import type { Chart, KLineData, OverlayEvent, Point } from 'klinecharts';

export type DrawingSnap = 'off' | 'weak' | 'strong';
export const pricePane = 'candle_pane';
const weakDistance = 8;

export function candleIndexAtOrAfter(bars: readonly Pick<KLineData, 'timestamp'>[], timestamp: number): number {
  let low = 0, high = bars.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (bars[middle].timestamp < timestamp) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function snapAnchorPrice(chart: Chart, point: Partial<Point>, mode: DrawingSnap): number | undefined {
  const { value, timestamp } = point;
  if (value === undefined || mode === 'off') return value;
  const bars = chart.getDataList();
  let candle = point.dataIndex === undefined ? undefined : bars[point.dataIndex];
  if (timestamp !== undefined && candle?.timestamp !== timestamp) {
    const candidate = bars[candleIndexAtOrAfter(bars, timestamp)];
    candle = candidate?.timestamp === timestamp ? candidate : undefined;
  }
  const axis = chart.getYAxes({ paneId: pricePane })[0];
  if (!candle || !axis) return value;
  const y = axis.convertToPixel(value);
  let nearest = value, distance = Infinity;
  for (const price of [candle.open, candle.high, candle.low, candle.close]) {
    const difference = Math.abs(y - axis.convertToPixel(price));
    if (difference < distance) {
      nearest = price;
      distance = difference;
    }
  }
  return mode === 'weak' && distance > weakDistance ? value : nearest;
}

export function pricePlotOffset(chart: Chart, { pageX, pageY }: Pick<OverlayEvent<unknown>, 'pageX' | 'pageY'>) {
  const plot = chart.getDom(pricePane, 'main')?.getBoundingClientRect();
  if (!plot || pageX === undefined || pageY === undefined) return;
  const x = pageX - window.scrollX - plot.left, y = pageY - window.scrollY - plot.top;
  return x >= 0 && x < plot.width && y >= 0 && y < plot.height ? { x, y } : undefined;
}

export function magnetPlacement(chart: Chart, mode: () => DrawingSnap) {
  let preview: { index: number; point: Partial<Point> } | undefined;
  return (event: OverlayEvent<unknown>) => {
    const { overlay, pageX, pageY } = event;
    if (pageX === undefined || pageY === undefined) return;
    const index = overlay.currentStep - 1;
    if (pricePlotOffset(chart, event)) {
      const point = overlay.points[index];
      if (point && point.value !== undefined && (point.timestamp !== undefined || point.dataIndex !== undefined)) {
        point.value = snapAnchorPrice(chart, point, mode());
        preview = { index, point: { ...point } };
      }
    // Axis hover can contain a price but no timestamp. Keep the point from the same drawing step.
    } else if (preview?.index === index) overlay.points[index] = { ...preview.point };
    else overlay.points.splice(index);
  };
}
