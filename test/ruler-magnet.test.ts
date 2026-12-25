import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Chart } from 'klinecharts';
import { snapAnchorPrice } from '../src/drawing-magnet.mts';
import { measureRange } from '../src/ruler-measurement.mts';

const start = Date.UTC(2026, 10, 23);
const hour = 3_600_000;
const candles = [
  { timestamp: start, open: 100, high: 180, low: 60, close: 130, volume: 11 },
  { timestamp: start + 4 * hour, open: 135, high: 170, low: 120, close: 150, volume: 23 },
  { timestamp: start + 12 * hour, open: 145, high: 190, low: 130, close: 180, volume: 37 }
];
const chart = {
  getDataList: () => candles,
  getYAxes: () => [{ convertToPixel: (price: number) => 300 - Math.log(price) * 100 }]
} as unknown as Chart;

test('all four OHLC levels participate and distance is measured on the price scale', () => {
  for (const [value, expected] of [[61, 60], [97, 100], [123, 130], [174, 180]]) {
    assert.equal(snapAnchorPrice(chart, { dataIndex: 0, value }, 'strong'), expected);
  }
  // 155 is arithmetically equidistant from 130 and 180 but closer to 180 on this scale.
  assert.equal(snapAnchorPrice(chart, { timestamp: start, value: 155 }, 'strong'), 180);
});

test('weak magnet releases outside its pixel threshold, off is free, and missing candles never snap', () => {
  assert.equal(snapAnchorPrice(chart, { dataIndex: 0, value: 104 }, 'weak'), 100);
  assert.equal(snapAnchorPrice(chart, { dataIndex: 0, value: 114 }, 'weak'), 114);
  assert.equal(snapAnchorPrice(chart, { dataIndex: 0, value: 104 }, 'off'), 104);
  assert.equal(snapAnchorPrice(chart, { dataIndex: 3, value: 175 }, 'strong'), 175);
  assert.equal(snapAnchorPrice(chart, { timestamp: start + 8 * hour, value: 175 }, 'strong'), 175);
});

test('ruler reports direction, price, ticks, elapsed time, bars and volume across a history gap', () => {
  const first = { timestamp: start, value: 100 };
  const last = { timestamp: start + 12 * hour, value: 180 };
  assert.deepEqual(measureRange(candles, first, last, 0.25), {
    change: 80, percent: 80, ticks: 320, bars: 2, elapsed: 12 * hour, volume: 71
  });
  assert.deepEqual(measureRange(candles, last, first, 0.25), {
    change: -80, percent: -80 / 180 * 100, ticks: -320, bars: -2, elapsed: 12 * hour, volume: 71
  });
  assert.deepEqual(measureRange(candles, first, { ...first, value: 130 }, 0.25), {
    change: 30, percent: 30, ticks: 120, bars: 0, elapsed: 0, volume: 11
  });
});
