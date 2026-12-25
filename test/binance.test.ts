import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binanceBars, binanceQuotes } from '../src/binance.ts';
import { MarketStore } from '../src/data.ts';
import { candleCacheKey, SYMBOLS } from '../src/model.ts';

test('requests USD-M futures for every instrument and excludes the before timestamp', async () => {
  const requested: string[] = [];
  const request = async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, 'https://fapi.binance.com/fapi/v1/klines');
    requested.push(url.searchParams.get('symbol') ?? '');
    assert.equal(url.searchParams.get('endTime'), '1735689599999');
    return Response.json([[1735689300000, '10', '13', '9', '12', '27', 1735689599999]]);
  };
  for (const symbol of SYMBOLS) {
    assert.deepEqual(await binanceBars(symbol, '5m', { limit: 1000, before: 1735689600000 }, request),
      [{ timestamp: 1735689300000, open: 10, high: 13, low: 9, close: 12, volume: 27 }]);
  }
  assert.deepEqual(requested, SYMBOLS);
});

test('calculates watchlist changes from the current daily open and close despite a conflicting 24-hour ticker', async () => {
  const seen: string[] = [];
  const day = Math.floor(Date.now() / 86_400_000) * 86_400_000;
  const request = async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://fapi.binance.com');
    const symbol = url.searchParams.get('symbol') ?? '';
    seen.push(symbol);
    if (url.pathname.endsWith('/ticker/24hr')) {
      return Response.json({ symbol, lastPrice: '68', priceChange: '1.44', priceChangePercent: '2.16' });
    }
    assert.equal(url.pathname, '/fapi/v1/klines');
    assert.equal(url.searchParams.get('interval'), '1d');
    assert.equal(url.searchParams.get('startTime'), String(day));
    assert.equal(url.searchParams.get('limit'), '1');
    const close = symbol === 'SOLUSDT' ? '68' : symbol === 'ETHUSDT' ? '72' : '80';
    return symbol === 'CLUSDT' ? new Response('', { status: 503 })
      : Response.json([[day, '80', '85', '60', close, '27']]);
  };
  assert.deepEqual(await binanceQuotes(request),
    SYMBOLS.filter(symbol => symbol !== 'CLUSDT').map(symbol => ({ symbol, timestamp: day,
      ...(symbol === 'SOLUSDT' ? { price: 68, change: -12, percent: -15 }
        : symbol === 'ETHUSDT' ? { price: 72, change: -8, percent: -10 }
        : { price: 80, change: 0, percent: 0 }) })));
  assert.deepEqual(seen, SYMBOLS);
});

test('rejects stale UTC sessions, missing daily candles, and a zero daily open', async () => {
  const day = Math.floor(Date.now() / 86_400_000) * 86_400_000;
  for (const response of [[], [[day-86_400_000, '80','85','60','68','27']], [[day,'0','85','0','68','27']]]) {
    await assert.rejects(binanceQuotes(async () => Response.json(response), ['SOLUSDT']), /daily candle|requested UTC boundaries/);
  }
});

test('isolates legacy spot candles and history cursors without changing drawing identities', () => {
  const store = new MarketStore(':memory:');
  const instrument = 'binance:BTCUSDT';
  const future = candleCacheKey(instrument);
  const candle = { timestamp: 1735689300000, open: 10, high: 13, low: 9, close: 12, volume: 27 };
  const drawing = { id: 'existing', kind: 'level' as const, anchors: [{ timestamp: candle.timestamp, value: 12 }], text: '' };
  try {
    store.putBars(instrument, '5m', [candle]);
    store.saveHistoryProgress(instrument, '5m', candle.timestamp, true);
    store.saveDrawing(instrument, drawing);
    store.putBars(future, '5m', [{ ...candle, close: 13 }]);
    assert.notEqual(future, instrument);
    assert.deepEqual(store.bars(future, '5m'), [{ ...candle, close: 13 }]);
    assert.deepEqual(store.bars(instrument, '5m'), [candle]);
    assert.equal(store.historyProgress(future, '5m'), undefined);
    assert.deepEqual(store.drawings(instrument), [drawing]);
    assert.equal(candleCacheKey('binance:SPYUSDT'), 'binance:SPYUSDT');
    assert.equal(candleCacheKey('binance:CLUSDT'), 'binance:CLUSDT');
  } finally {
    store.close();
  }
});

test('requests the futures host for perpetuals and reports throttling', async () => {
  const request = async (input: URL | RequestInfo) => {
    assert.equal(new URL(String(input)).origin, 'https://fapi.binance.com');
    return new Response('', { status: 429, headers: { 'Retry-After': '120' } });
  };
  await assert.rejects(binanceBars('CLUSDT', '1w', { limit: 2 }, request), /rate limit/i);
});
