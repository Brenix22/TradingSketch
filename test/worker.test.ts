import { mkdtemp, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { MarketStore } from '../src/data.ts';
import { DETAILS, DURATIONS, shiftBucket, INTERVALS, SYMBOLS, candleCacheKey, type Backfill, type Bar, type Page, type Quote } from '../src/model.ts';
import type { WorkerRequest } from '../src/worker.ts';

const launch = DETAILS.BTCUSDT.start;
const step = DURATIONS['5m'];
const providerCount = 2_250;

async function fixture(context: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'analogue-worker-test-'));
  const database = join(folder, 'market.sqlite');
  const workers: Worker[] = [];
  const files = ['prices-5m.csv', 'prices-15m.csv', 'market.sqlite', 'market.sqlite-shm', 'market.sqlite-wal'];
  context.after(async () => {
    for (const worker of workers) await worker.terminate();
    for (const file of files) await rm(join(folder, file), { force: true });
    await rmdir(folder);
  });

  function start(offline = false) {
    const workerUrl = new URL('../src/worker.ts', import.meta.url).href;
    const script = `
      import { parentPort } from 'node:worker_threads';
      const bars = Array.from({ length: ${providerCount + 1} }, (_, index) =>
        [${launch} + index * ${step}, '10', '13', '9', '12', '27']);
      globalThis.fetch = async input => {
        const url = new URL(String(input));
        const params = url.searchParams;
        parentPort.postMessage({ call: url.pathname + url.search });
        if (${offline}) throw new Error('Fixture is offline.');
        const symbol = params.get('symbol');
        if (url.pathname.endsWith('/exchangeInfo')) {
          const contract = { symbol: 'ADAUSDT', baseAsset: 'ADA', status: 'TRADING', contractType: 'PERPETUAL',
            quoteAsset: 'USDT', onboardDate: ${launch}, filters: [
              { filterType: 'PRICE_FILTER', tickSize: '0.0001' }, { filterType: 'LOT_SIZE', stepSize: '1' }
            ] };
          return Response.json({ symbols: [contract, { ...contract, symbol: 'ADAUSDC', quoteAsset: 'USDC' },
            { ...contract, symbol: 'OLDUSDT', status: 'SETTLING' }, { ...contract, symbol: 'BADUSDT', filters: [] }] });
        }
        if (!url.pathname.endsWith('/klines')) throw new Error('Unexpected fixture endpoint.');
        if (params.get('interval') === '1d' && params.get('limit') === '1')
          return Response.json([[Number(params.get('startTime')), '10', '13', '9', '12', '27']]);
        const ends = params.has('endTime') ? Number(params.get('endTime')) : Infinity;
        const starts = params.has('startTime') ? Number(params.get('startTime')) : 0;
        const limit = Number(params.get('limit'));
        const available = (starts ? bars : bars.slice(0, -1)).filter(row => row[0] >= starts && row[0] <= ends);
        return Response.json(starts ? available.slice(0, limit) : available.slice(-limit));
      };
      await import(${JSON.stringify(workerUrl)});
    `;
    const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(script)}`), { workerData: database });
    workers.push(worker);
    const calls: string[] = [];
    let next = 0;
    const requests = new Map<number, { resolve(value: unknown): void; reject(reason: Error): void }>();
    worker.on('message', ({ id, result, error, call }) => {
      if (call) { calls.push(call); return; }
      const request = requests.get(id);
      if (!request) return;
      requests.delete(id);
      if (error) request.reject(new Error(error));
      else request.resolve(result);
    });
    worker.on('error', error => {
      for (const request of requests.values()) request.reject(error);
      requests.clear();
    });
    function run<T>(message: WorkerRequest): Promise<T> {
      return new Promise((resolve, reject) => {
        const id = ++next;
        requests.set(id, { resolve: value => resolve(value as T), reject });
        worker.postMessage({ id, message });
      });
    }
    return { run, calls, stop: () => worker.terminate() };
  }

  return { start, folder };
}

test('discovered USDT perpetuals load bars and targeted quotes and survive an offline restart', async context => {
  const { start } = await fixture(context);
  const online = start();
  const request = { instrument: 'binance:ADAUSDT', interval: '5m' } as const;
  await assert.rejects(online.run({ op: 'bars', request }), /Unknown instrument/);
  const [catalog, concurrent] = await Promise.all([online.run({ op: 'catalog' }), online.run({ op: 'catalog' })]);
  assert.deepEqual(catalog, [{ symbol: 'ADAUSDT', name: 'ADA', start: launch, tickSize: 0.0001, quantityStep: 1 }]);
  assert.deepEqual(concurrent, catalog);
  assert.equal(online.calls.filter(path => path.endsWith('/exchangeInfo')).length, 1);
  const page = await online.run<Page>({ op: 'bars', request });
  assert.equal(page.bars.length, 1000);
  assert.deepEqual((await online.run<Quote[]>({ op: 'quotes', symbols: ['ADAUSDT'] })).map(row => row.symbol), ['ADAUSDT']);
  await assert.rejects(online.run({ op: 'quotes', symbols: ['UNKNOWNUSDT'] }), /Unknown instrument/);
  await online.stop();
  const offline = start(true);
  assert.deepEqual((await offline.run<Page>({ op: 'bars', request })).bars, page.bars);
  assert.deepEqual(await offline.run({ op: 'catalog' }), catalog);
});

test('worker serves all supported demo intervals and pages older data without overlap', async context => {
  const { start } = await fixture(context);
  const { run, calls } = start();
  for (const interval of INTERVALS) {
    const request = { instrument: 'demo:BTCUSDT' as const, interval };
    const first = await run<Page>({ op: 'bars', request });
    assert.ok(first.bars.length > 0);
    if (first.bars.length===1) assert.ok(shiftBucket(first.bars[0].timestamp,interval)>=Date.UTC(2026,0,1));
    else assert.equal(first.bars[1].timestamp,shiftBucket(first.bars[0].timestamp,interval));
    const older = await run<Page>({ op: 'bars', request: { ...request, before: first.bars[0].timestamp } });
    if (first.more) assert.equal(older.bars.at(-1)?.timestamp, shiftBucket(first.bars[0].timestamp,interval,-1));
    else assert.equal(older.bars.length, 0);
  }
  assert.deepEqual(calls, []);
});

test('worker imports, updates, and derives candles without discarding older finer CSV history', async context => {
  const { start, folder } = await fixture(context);
  const { run, calls } = start();
  const five = join(folder, 'prices-5m.csv');
  const fifteen = join(folder, 'prices-15m.csv');
  const day = Date.UTC(2025, 0, 1);
  const instrument = 'import:BTCUSDT';
  const row = (timestamp: number, close: number) => `${timestamp},10,40,9,${close},5`;
  const rows = Array.from({ length: 24 }, (_, index) => row(day + index * step, index + 10));
  await writeFile(five, rows.join('\n'));
  assert.deepEqual(await run({ op: 'import', request: { instrument, interval: '5m' }, filename: five }), {
    count: 24, intervals: INTERVALS.filter(k=>!k.endsWith('m') || parseInt(k)%5===0)
  });
  const hourly = { instrument, interval: '1h' as const };
  const custom = await run<Page>({op:'bars',request:{instrument,interval:'90m'}});
  assert.deepEqual(custom.bars,[{timestamp:day,open:10,high:40,low:9,close:27,volume:90}]);
  assert.deepEqual((await run<Page>({ op: 'bars', request: hourly })).bars.map(bar => bar.close), [21, 33]);
  const localFifteen = day + DURATIONS['1h'];
  await writeFile(fifteen, [row(localFifteen, 38), row(localFifteen + DURATIONS['15m'], 39)].join('\n'));
  await run({ op: 'import', request: { instrument, interval: '15m' }, filename: fifteen });
  const combined = await run<Page>({ op: 'bars', request: hourly });
  assert.deepEqual(combined.bars.map(bar => [bar.timestamp, bar.open, bar.high, bar.low, bar.close, bar.volume]), [
    [day, 10, 40, 9, 21, 60], [localFifteen, 10, 40, 9, 33, 40]
  ]);
  assert.deepEqual((await run<Page>({ op: 'bars', request: { ...hourly, interval: '15m' } })).bars.map(bar => bar.close),
    [12, 15, 18, 21, 38, 39, 30, 33]);
  assert.deepEqual((await run<Page>({ op: 'bars', request: { ...hourly, before: localFifteen } })).bars,
    combined.bars.slice(0, 1));
  const update = row(day + 23 * step, 37);
  await writeFile(five, update);
  await run({ op: 'import', request: { instrument, interval: '5m' }, filename: five });
  assert.equal((await run<Page>({ op: 'bars', request: { instrument, interval: '5m' } })).bars.length, 24);
  assert.equal((await run<Page>({ op: 'bars', request: hourly })).bars.at(-1)?.close, 37);
  assert.deepEqual(calls, []);
});

test('worker rejects either order of conflicting CSV rows before writing and accepts a separate correction', async context => {
  const { start, folder } = await fixture(context);
  const session = start();
  const filename = join(folder, 'prices-5m.csv');
  const request = { instrument: 'import:BTCUSDT', interval: '5m' } as const;
  const derived = { ...request, interval: '15m' as const };
  const candle = '1735689900000,101,112,98,111,22';
  const correction = '1735689900000,101,109,92,94,222';
  const importRows = async (...rows: string[]) => {
    await writeFile(filename, rows.join('\n'));
    return session.run<{ count: number }>({ op: 'import', request, filename });
  };
  const bars = async (scope: typeof request | typeof derived = request) =>
    (await session.run<Page>({ op: 'bars', request: scope })).bars;
  assert.equal((await importRows('1735689600000,100,120,95,101,20', candle, candle,
    '1735690200000,103,113,99,105,24')).count, 3);
  const before = await bars();
  const aggregate = await bars(derived);

  for (const conflicting of [[candle, correction], [correction, candle]]) {
    await assert.rejects(importRows('1735690500000,105,116,100,110,26', ...conflicting,
      '1735690200000,103,114,99,109,25'),
      /CSV lines 2 and 3.*2025-01-01T00:05:00\.000Z/);
    assert.deepEqual(await bars(), before);
    assert.deepEqual(await bars(derived), aggregate);
  }
  assert.equal((await importRows(correction)).count, 1);
  assert.deepEqual((await bars())[1], { timestamp: 1735689900000, open: 101, high: 109, low: 92, close: 94, volume: 222 });
  const corrected = await bars();
  await session.stop();
  assert.deepEqual((await start().run<Page>({ op: 'bars', request })).bars, corrected);
});

test('worker refreshes, pages futures, and resumes backfill across restart with the earliest history cached offline', async context => {
  const { start } = await fixture(context);
  const series = { instrument: 'binance:BTCUSDT' as const, interval: '5m' as const };
  let session = start();
  const first = await session.run<Page>({ op: 'bars', request: series });
  assert.equal(first.bars.length, 1_000);
  assert.equal(first.bars.at(-1)?.timestamp, launch + (providerCount - 1) * step);
  const older = await session.run<Page>({ op: 'bars', request: { ...series, before: first.bars[0].timestamp } });
  assert.equal(older.bars.length, 1_000);
  assert.equal(older.bars.at(-1)?.timestamp, first.bars[0].timestamp - step);
  assert.equal(older.more, true);
  const refreshed = await session.run<Bar[]>({ op: 'refresh', request: series });
  assert.deepEqual(refreshed.map(bar => bar.timestamp), [launch + (providerCount - 1) * step, launch + providerCount * step]);
  const firstCursor = await session.run<Backfill>({ op: 'backfill', request: series });
  assert.deepEqual(firstCursor, { before: launch + 1_250 * step, done: false });
  await session.stop();
  session = start();
  const nextCursor = await session.run<Backfill>({ op: 'backfill', request: series });
  assert.deepEqual(nextCursor, { before: launch + 250 * step, done: false });
  assert.match(session.calls[0], new RegExp(`endTime=${firstCursor.before - 1}`));
  const earliest = await session.run<Backfill>({ op: 'backfill', request: series });
  assert.deepEqual(earliest, { before: launch, done: true });
  const quotes = await session.run<Quote[]>({ op: 'quotes' });
  assert.deepEqual(quotes.map(quote => quote.symbol), [...SYMBOLS]);
  await session.stop();

  session = start(true);
  assert.deepEqual(await session.run<Backfill>({ op: 'backfill', request: series }), earliest);
  const lastPage = await session.run<Page>({ op: 'bars', request: { ...series, before: nextCursor.before } });
  assert.equal(lastPage.bars.length, 250);
  assert.equal(lastPage.bars[0].timestamp, launch);
  assert.equal(lastPage.more, false);
  assert.equal(lastPage.error, undefined);
  assert.deepEqual(session.calls, []);

  const latestOffline = await session.run<Page>({ op: 'bars', request: series });
  assert.match(latestOffline.error ?? '', /unreachable/i);
  assert.equal(latestOffline.bars.at(-1)?.timestamp, launch + providerCount * step);
});

test('worker resumes a legacy backfill marked complete without reaching the contract listing', async context => {
  const { start, folder } = await fixture(context);
  const series = { instrument: 'binance:BTCUSDT' as const, interval: '5m' as const };
  const store = new MarketStore(join(folder, 'market.sqlite'));
  const oldCursor = launch + 5 * step;
  try {
    store.saveHistoryProgress(candleCacheKey(series.instrument), series.interval, oldCursor, true);
  } finally {
    store.close();
  }
  const { run, calls } = start();
  const page = await run<Page>({ op: 'bars', request: { ...series, before: oldCursor } });
  assert.deepEqual(page.bars.map(bar => bar.timestamp), Array.from({ length: 5 }, (_, index) => launch + index * step));
  assert.deepEqual(await run<Backfill>({ op: 'backfill', request: series }), { before: launch, done: true });
  assert.equal(calls.length, 2);
});
