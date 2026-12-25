import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MarketStore, parseCsv, demoCandles, validateInterval } from '../src/data.ts';
import { marketError } from '../src/market-errors.ts';

const csv = 'timestamp,open,high,low,close,volume\n1735689600000,10,13,9,12,27\n1735689900000000,12,15,11,14,39';

test('imports normalized, ordered OHLCV and a repeated import does not duplicate candles', () => {
  const store = new MarketStore(':memory:');
  try {
    const rows = parseCsv(csv);
    store.putBars('import:BTCUSDT', '5m', rows);
    store.putBars('import:BTCUSDT', '5m', rows);
    assert.deepEqual(store.bars('import:BTCUSDT', '5m', 10), [
      { timestamp: 1735689600000, open: 10, high: 13, low: 9, close: 12, volume: 27 },
      { timestamp: 1735689900000, open: 12, high: 15, low: 11, close: 14, volume: 39 }
    ]);
    assert.deepEqual(store.bars('import:BTCUSDT', '5m', 1, 1735689900000), [rows[0]]);
  } finally {
    store.close();
  }
});

test('rejects an invalid candle with a useful line number', () => {
  assert.throws(() => parseCsv('1735689600000,10,11,9,12,1'), /line 1/i);
});

test('deduplicates equivalent candles and reports both physical lines of a conflicting candle', () => {
  const original = '1735689900000,101,112,98,111,22';
  const repeat = '2025-01-01T03:05:00+03:00,101.0,112.00,98,111,22.0';
  const prefix = `timestamp,open,high,low,close,volume\r\n\r\n${original}\r\n${repeat}`;
  assert.deepEqual(parseCsv(prefix), parseCsv(original));

  assert.throws(() => parseCsv(`${prefix}\r\n2025-01-01T00:05:00Z,101,112,98,111,23`), (error: Error) => {
    assert.match(error.message, /CSV lines 3 and 5.*2025-01-01T00:05:00\.000Z/);
    const localized = marketError(`Error invoking remote method 'market:import': Error: ${error.message}`);
    assert.match(localized, /строках 3 и 5/i);
    assert.match(localized, /2025-01-01T00:05:00\.000Z/);
    return true;
  });
});

test('daily dates parse at UTC midnight and a 15-minute file cannot silently become a five-minute series', () => {
  assert.equal(parseCsv('2025-01-01,10,13,9,12,27')[0].timestamp, 1735689600000);
  const bars = parseCsv('1735689600000,10,13,9,12,27\n1735690500000,12,15,11,14,39');
  assert.doesNotThrow(() => validateInterval(bars, '15m'));
  assert.throws(() => validateInterval(bars, '5m'), /different timeframe/i);
});

test('rejects impossible calendar dates instead of importing candles in a later month', () => {
  assert.throws(() => parseCsv('2025-02-29,10,13,9,12,27'), /invalid timestamp/i);
  assert.throws(() => parseCsv('2025-02-30T12:00:00-05:00,10,13,9,12,27'), /invalid timestamp/i);
  assert.equal(parseCsv('2024-02-29,10,13,9,12,27')[0].timestamp, Date.UTC(2024, 1, 29));
});

test('validates a sparse five-minute file from the common cadence of its gaps', () => {
  const rows = parseCsv('2025-01-01T00:00:00Z,10,13,9,12,27\n2025-01-01T00:10:00Z,12,15,11,14,39\n2025-01-01T00:25:00Z,14,17,13,16,20');
  assert.doesNotThrow(() => validateInterval(rows, '5m'));
  assert.throws(() => validateInterval(rows, '15m'), /timeframe/i);
});

test('a history download can resume at its previously saved cursor', () => {
  const store = new MarketStore(':memory:');
  try {
    assert.equal(store.historyProgress('binance:BTCUSDT', '5m'), undefined);
    store.saveHistoryProgress('binance:BTCUSDT', '5m', 1735689600000, false);
    assert.deepEqual(store.historyProgress('binance:BTCUSDT', '5m'), { before: 1735689600000, done: false });
    store.saveHistoryProgress('binance:BTCUSDT', '5m', 1577836800000, true);
    assert.deepEqual(store.historyProgress('binance:BTCUSDT', '5m'), { before: 1577836800000, done: true });
  } finally {
    store.close();
  }
});

test('the five-minute demo fixture covers one year and supports all six resolutions', () => {
  const bars = demoCandles('BTCUSDT', '5m');
  assert.equal(bars.length, 105120);
  assert.equal(bars.at(-1)!.timestamp - bars[0].timestamp, 105119 * 300000);
  for (const interval of ['15m', '1h', '4h', '1d', '1w'] as const) {
    assert.ok(demoCandles('BTCUSDT', interval).length >= 52);
  }
});

test('drawings can be saved, edited and deleted without leaking into another instrument', () => {
  const store = new MarketStore(':memory:');
  const drawing = {
    id: 'test-zone',
    kind: 'zone' as const,
    anchors: [{ timestamp: 1735689600000, value: 10 }, { timestamp: 1735689900000, value: 14 }],
    text: ''
  };
  try {
    store.saveDrawing('demo:BTCUSDT', drawing);
    store.saveDrawing('demo:BTCUSDT', { ...drawing, text: 'Updated' });
    assert.deepEqual(store.drawings('demo:BTCUSDT'), [{ ...drawing, text: 'Updated' }]);
    assert.deepEqual(store.drawings('demo:ETHUSDT'), []);
    store.removeDrawing('demo:BTCUSDT', drawing.id);
    assert.deepEqual(store.drawings('demo:BTCUSDT'), []);
  } finally {
    store.close();
  }
});
