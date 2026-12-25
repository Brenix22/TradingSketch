import type { Chart, KLineData } from 'klinecharts';
import { candleIndexAtOrAfter, pricePane } from './drawing-magnet.mts';
import type { Anchor } from './model.ts';

type Bars = readonly Pick<KLineData, 'timestamp'>[];

export function markerIndexAtTime(bars: Bars, timestamp: number, duration: number): number {
  if (bars.length < 2) return (timestamp - (bars[0]?.timestamp ?? timestamp)) / duration;
  const index = Math.max(0, Math.min(bars.length - 2, candleIndexAtOrAfter(bars, timestamp) - 1));
  const start = bars[index].timestamp, end = bars[index + 1].timestamp;
  return index + (timestamp - start) / (end - start);
}

export function markerTimeAtIndex(bars: Bars, index: number, duration: number): number {
  if (bars.length < 2) return Math.round((bars[0]?.timestamp ?? 0) + index * duration);
  const segment = Math.max(0, Math.min(bars.length - 2, Math.floor(index)));
  const start = bars[segment].timestamp, end = bars[segment + 1].timestamp;
  return Math.round(start + (index - segment) * (end - start));
}

export function markerPixels(chart: Chart, anchors: Anchor[], duration: number) {
  const bars = chart.getDataList();
  return chart.convertToPixel(anchors.map(({ timestamp, value }) => ({
    dataIndex: markerIndexAtTime(bars, timestamp, duration), value
  })), { paneId: pricePane });
}
