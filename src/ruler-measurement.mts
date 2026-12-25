import type { KLineData } from 'klinecharts';
import { candleIndexAtOrAfter } from './drawing-magnet.mts';
import type { Anchor } from './model.ts';

type Endpoint = Anchor & { dataIndex?: number };

export function measureRange(candles: readonly KLineData[], start: Endpoint, end: Endpoint, tickSize: number) {
  const first = start.dataIndex ?? candleIndexAtOrAfter(candles, start.timestamp);
  const last = end.dataIndex ?? candleIndexAtOrAfter(candles, end.timestamp);
  const change = end.value - start.value;
  let volume = 0;
  const stop = Math.min(candles.length - 1, Math.max(first, last));
  for (let index = Math.max(0, Math.min(first, last)); index <= stop; index++) {
    volume += candles[index].volume ?? 0;
  }
  return {
    change,
    percent: start.value === 0 ? undefined : change / Math.abs(start.value) * 100,
    ticks: Math.round(change / tickSize),
    bars: last - first,
    elapsed: Math.abs(end.timestamp - start.timestamp),
    volume
  };
}
