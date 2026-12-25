import assert from 'node:assert/strict';
import { mkdtemp, readFile, rmdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Worker } from 'node:worker_threads';
import { binanceBars, binanceQuotes } from '../src/binance.ts';
import { aggregate, bucketStart, MarketStore, parseCsv, validateInterval } from '../src/data.ts';
import { DETAILS, type Backfill, type Bar, type Page, type Series } from '../src/model.ts';
import type { WorkerRequest } from '../src/worker.ts';

type RawBar = [number, string, string, string, string, string, ...unknown[]];
type ExchangeInterval = '5m' | '15m' | '1h';
const reference = JSON.parse(await readFile(new URL('./fixtures/binance-btcusdt-2025-01-01.json', import.meta.url), 'utf8')) as {
  requests: Record<ExchangeInterval, { rows: RawBar[] }>;
};
const base = Date.UTC(2025, 0, 1);
const step = 300_000;
const series = { instrument: 'binance:BTCUSDT', interval: '5m' } satisfies Series;
const row = (timestamp: number, close = 12): RawBar => [timestamp, '10', '25', '8', String(close), '4'];
const fields = ({ timestamp, open, high, low, close, volume }: Bar) => [timestamp, open, high, low, close, Number(volume.toFixed(3))];
const csv = (rows: RawBar[]) => ['open_time,open,high,low,close,volume', ...rows.map(bar => bar.slice(0, 6).join(','))].join('\n');
const exchangeFields = (interval: ExchangeInterval) => reference.requests[interval].rows.map(bar => bar.slice(0, 6).map(Number));

type ResponseFixture = { rows?: RawBar[]; offline?: true; wait?: true };

function startWorker(context: TestContext, fixtures: ResponseFixture[]) {
  const workerUrl = new URL('../src/worker.ts', import.meta.url).href;
  const script = `
    import { parentPort } from 'node:worker_threads';
    const fixtures = ${JSON.stringify(fixtures)};
    let release = () => {};
    parentPort.on('message', request => {
      if (request.id === 0) release();
    });
    globalThis.fetch = async input => {
      const url = new URL(String(input));
      const fixture = fixtures.shift();
      if (!fixture || !url.pathname.endsWith('/klines')) {
        throw new Error('Unexpected request in market-data fixture');
      }
      parentPort.postMessage({ call: url.search });
      if (fixture.wait) {
        await new Promise(resolve => { release = resolve; });
      }
      if (fixture.offline) throw new Error('Offline fixture');
      return Response.json(fixture.rows);
    };
    await import(${JSON.stringify(workerUrl)});
  `;
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(script)}`), { workerData: ':memory:' });
  context.after(() => worker.terminate());
  const calls: URLSearchParams[] = [];
  const requests = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
  let nextId = 0;
  worker.on('message', ({ id, result, error, call }) => {
    if (call) {
      calls.push(new URLSearchParams(call));
      return;
    }
    const pending = requests.get(id);
    if (!pending) return;
    requests.delete(id);
    if (error) pending.reject(new Error(error));
    else pending.resolve(result);
  });
  worker.on('error', error => {
    for (const pending of requests.values()) pending.reject(error);
    requests.clear();
  });
  function run<T>(message: WorkerRequest): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      requests.set(id, { resolve: value => resolve(value as T), reject });
      worker.postMessage({ id, message });
    });
  }
  return { calls, run, release: () => worker.postMessage({ id: 0, message: { op: 'drawings', instrument: 'demo:BTCUSDT' } }) };
}

async function importFile(context: TestContext, content: string) {
  const folder = await mkdtemp(join(tmpdir(), 'analogue-qa-data-'));
  const filename = join(folder, 'ohlcv.csv');
  context.after(async () => {
    await rm(filename, { force: true });
    await rmdir(folder);
  });
  await writeFile(filename, content);
  return filename;
}

const options = { timeout: 10_000 };

test('DATA-16 reports incomplete higher buckets when an input candle is missing', options, async context => {
  const { run } = startWorker(context, []);
  const incomplete = reference.requests['5m'].rows.filter((_, index) => index !== 2);
  const instrument = 'import:BTCUSDT';
  const filename = await importFile(context, csv(incomplete));
  await run({ op: 'import', request: { instrument, interval: '5m' }, filename });
  const page = await run<Page>({ op: 'bars', request: { instrument, interval: '15m' } });
  assert.deepEqual(page.bars.map(fields), exchangeFields('15m').slice(1));
  assert.match(page.error ?? '', /Omitted 1 incomplete 15m candle/);
});

test('DATA-17 preserves a retryable history cursor after a transient offline page error', options, async context => {
  const cachedRows = Array.from({ length: 1_003 }, (_, index) => row(base + index * step));
  cachedRows.splice(1, 1);
  const { run, calls } = startWorker(context, [
    { rows: cachedRows.slice(0, 3) }, { rows: cachedRows.slice(-1_000) }, { offline: true },
    { rows: [row(base), row(base + step)] }
  ]);
  const boundary = base + 4 * step;
  await run<Page>({ op: 'bars', request: { ...series, before: boundary } });
  const initial = await run<Page>({ op: 'bars', request: series });
  assert.equal(initial.more, true);
  const history = await run<Page>({ op: 'bars', request: { ...series, before: initial.bars[0].timestamp } });
  assert.match(history.error ?? '', /unreachable/i);
  assert.equal(history.more, true);
  assert.deepEqual(history.bars.map(bar => bar.timestamp), [base + 2 * step]);
  const retry = await run<Page>({ op: 'bars', request: { ...series, before: history.bars[0].timestamp } });
  assert.equal(calls[3].get('endTime'), String(base + 2 * step - 1));
  assert.equal(retry.error, undefined);
  assert.deepEqual(retry.bars.map(bar => bar.timestamp), [base, base + step]);
});

test('DATA-18 prevents a delayed stale update from overwriting a newer candle in cache', options, async context => {
  const { run, release } = startWorker(context, [
    { rows: [row(base)] }, { rows: [row(base, 13)], wait: true },
    { rows: [row(base, 19), row(base + step, 20)] }, { offline: true }
  ]);
  await run<Page>({ op: 'bars', request: series });
  const olderSnapshot = run<Bar[]>({ op: 'refresh', request: series });
  const newerSnapshot = await run<Page>({ op: 'bars', request: series });
  assert.equal(newerSnapshot.bars[0].close, 19);
  release();
  assert.deepEqual((await olderSnapshot).map(bar => bar.close), [19]);
  const cached = await run<Page>({ op: 'bars', request: series });
  assert.deepEqual(cached.bars.map(bar => bar.close), [19, 20], 'An offline chart must keep the newer closed value.');
});

test('DATA-19 rejects or deduplicates competing provider rows at the same open time', options, async () => {
  await assert.rejects(binanceBars('BTCUSDT', '5m', { limit: 10 }, async () => Response.json([row(base, 12), row(base, 19)])),
    /conflicting candles for the same open time/);
});

test('DATA-20 rejects invalid provider candle boundaries', options, async () => {
  await assert.rejects(binanceBars('BTCUSDT', '5m', { limit: 10 }, async () => Response.json([row(base + 1)])),
    /outside the requested UTC boundaries/);
});

test('DATA-21 keeps a gapped successful provider page eligible for history recovery', options, async context => {
  const { run } = startWorker(context, [{ rows: [row(base), row(base + 2 * step)] }]);
  const page = await run<Page>({ op: 'bars', request: series });
  assert.match(page.error ?? '', /history has a gap/i);
  assert.equal(page.more, true);
  assert.deepEqual(page.bars.map(bar => bar.timestamp), [base + 2 * step]);
});

test('DATA-22 signals an empty live refresh when the feed previously had current bars', options, async context => {
  const { run } = startWorker(context, [{ rows: [row(base)] }, { rows: [] }]);
  await run<Page>({ op: 'bars', request: series });
  await assert.rejects(run({ op: 'refresh', request: series }), /empty|stale|no candles/i);
});

test('DATA-25 retries an incomplete live span from the previous authoritative candle', options, async context => {
  const { run, calls } = startWorker(context, [
    { rows: [row(base)] }, { rows: [row(base), row(base + 2 * step)] },
    { rows: [row(base), row(base + step), row(base + 2 * step)] }
  ]);
  await run<Page>({ op: 'bars', request: series });
  await assert.rejects(run({ op: 'refresh', request: series }), /incomplete/i);
  const recovered = await run<Bar[]>({ op: 'refresh', request: series });
  assert.equal(calls[2].get('startTime'), String(base));
  assert.deepEqual(recovered.map(bar => bar.timestamp), [base, base + step, base + 2 * step]);
});
test('DATA-26 deduplicates matching exchange rows and sorts them by open time', options, async () => {
  const rows = await binanceBars('BTCUSDT', '5m', { limit: 10 }, async () =>
    Response.json([row(base + step, 17), row(base, 12), row(base + step, 17)]));
  assert.deepEqual(rows.map(bar => [bar.timestamp, bar.close]), [[base, 12], [base + step, 17]]);
});

test('DATA-27 rejects an out-of-window provider row on an exclusive history page', options, async () => {
  await assert.rejects(binanceBars('BTCUSDT', '5m', { limit: 10, before: base }, async () => Response.json([row(base)])),
    /outside the requested UTC boundaries/);
});

test('DATA-28 stops an incomplete history download at the gap and resumes at its exact cursor', options, async context => {
  const launch = DETAILS.BTCUSDT.start;
  const { run, calls } = startWorker(context, [
    { rows: [row(launch + 2 * step), row(launch + 4 * step)] },
    { rows: [row(launch + 2 * step)] },
    { rows: Array.from({ length: 4 }, (_, index) => row(launch + index * step)) }
  ]);
  assert.deepEqual(await run<Backfill>({ op: 'backfill', request: series }), { before: launch + 4 * step, done: false });
  await assert.rejects(run({ op: 'backfill', request: series }), /history is incomplete at this boundary/i);
  assert.deepEqual(await run<Backfill>({ op: 'backfill', request: series }), { before: launch, done: true });
  assert.equal(calls[1].get('endTime'), String(launch + 4 * step - 1));
  assert.equal(calls[2].get('endTime'), calls[1].get('endTime'));
});

test('DATA-01 decodes all 12 captured Binance five-minute trade-price candles', async () => {
  const actual = await binanceBars('BTCUSDT', '5m', { limit: 12 }, async () => Response.json(reference.requests['5m'].rows));
  assert.deepEqual(actual.map(fields), exchangeFields('5m'));
});

test('DATA-02 derives four fifteen-minute candles matching independently fetched Binance candles', () => {
  const derived = aggregate(parseCsv(csv(reference.requests['5m'].rows)), '15m');
  assert.deepEqual(derived.map(fields), exchangeFields('15m'));
});

test('DATA-03 serves a derived hourly Binance fixture via CSV import and worker paging', async context => {
  const { run } = startWorker(context, []);
  const instrument = 'import:BTCUSDT';
  const filename = await importFile(context, csv(reference.requests['5m'].rows));
  await run({ op: 'import', request: { instrument, interval: '5m' }, filename });
  const page = await run<Page>({ op: 'bars', request: { instrument, interval: '1h' } });
  assert.deepEqual(page.bars.map(fields), exchangeFields('1h'));
  assert.equal(page.more, false);
});

test('DATA-04 buckets the final millisecond of a week into the previous Monday UTC', () => {
  const monday = Date.UTC(2025, 0, 6);
  assert.equal(bucketStart(monday - 1, '1w'), Date.UTC(2024, 11, 30));
  assert.equal(bucketStart(monday, '1w'), monday);
});

test('DATA-05 rolls a daily candle at midnight UTC across a calendar-year boundary', () => {
  assert.equal(bucketStart(base - 1, '1d'), Date.UTC(2024, 11, 31));
  assert.equal(bucketStart(base, '1d'), base);
});

test('DATA-06 treats the two occurrences of a DST fold as distinct UTC instants', () => {
  const rows = parseCsv('2025-11-02T01:00:00-04:00,10,11,9,10,1\n2025-11-02T01:00:00-05:00,10,11,9,10,1');
  validateInterval(rows, '1h');
  assert.deepEqual(rows.map(bar => bar.timestamp), [Date.UTC(2025, 10, 2, 5), Date.UTC(2025, 10, 2, 6)]);
});

test('DATA-07 rejects a CSV timestamp with a time of day and no zone', () => {
  assert.throws(() => parseCsv('2025-01-01T00:00:00,10,11,9,10,1'), /invalid timestamp/i);
});

test('DATA-08 leaves an entirely absent higher-timeframe bucket empty', () => {
  const sparse = reference.requests['5m'].rows.filter((_, index) => index < 3 || index > 5);
  const candles = aggregate(parseCsv(csv(sparse)), '15m');
  assert.deepEqual(candles.map(fields), exchangeFields('15m').filter((_, index) => index !== 1));
});

test('DATA-09 preserves genuine zero volume while keeping exchange-shaped decimals', () => {
  assert.deepEqual(parseCsv('2025-01-01,11.250,11.250,11.250,11.250,0').map(fields), [[base, 11.25, 11.25, 11.25, 11.25, 0]]);
});

test('DATA-10 rejects a near-boundary CSV before upserting it', async context => {
  const { run } = startWorker(context, []);
  const instrument = 'import:BTCUSDT';
  const filename = await importFile(context, csv([row(base + 1)]));
  const request = { instrument, interval: '5m' } as const;
  await assert.rejects(run({ op: 'import', request, filename }), /outside the UTC 5m candle boundaries/);
  assert.deepEqual(await run<Page>({ op: 'bars', request }), { bars: [], more: false });
});

test('DATA-11 exposes a clear unavailable state on a cold offline candle load', async context => {
  const { run } = startWorker(context, [{ offline: true }]);
  const page = await run<Page>({ op: 'bars', request: series });
  assert.deepEqual(page.bars, []);
  assert.equal(page.more, false);
  assert.match(page.error ?? '', /unreachable/i);
});

test('DATA-12 reconciles three missed candles after connectivity returns', async context => {
  const source = reference.requests['5m'].rows.slice(0, 4);
  const { run, calls } = startWorker(context, [{ rows: source.slice(0, 1) }, { offline: true }, { rows: source }, { offline: true }]);
  await run<Page>({ op: 'bars', request: series });
  await assert.rejects(run({ op: 'refresh', request: series }), /unreachable/i);
  const refreshed = await run<Bar[]>({ op: 'refresh', request: series });
  assert.equal(calls[2].get('startTime'), String(base));
  assert.deepEqual(refreshed.map(fields), exchangeFields('5m').slice(0, 4));
  assert.deepEqual((await run<Page>({ op: 'bars', request: series })).bars.map(fields), refreshed.map(fields));
});

test('DATA-13 isolates an invalid quote payload and returns the remaining verified symbols', async () => {
  const results = await binanceQuotes(async input => {
    const params = new URL(String(input)).searchParams;
    return Response.json([[Number(params.get('startTime')), '10', '13', '9', params.get('symbol') === 'ETHUSDT' ? '' : '12', '27']]);
  });
  assert.deepEqual(results.map(quote => quote.symbol), ['BTCUSDT', 'SOLUSDT', 'SPYUSDT', 'CLUSDT']);
});

test('DATA-14 preserves the provider error when every quote request fails', async () => {
  await assert.rejects(binanceQuotes(async () => new Response('', { status: 503 })), /HTTP 503/);
});

test('DATA-15 isolates one candle across both sources and resolutions at the same timestamp', () => {
  const store = new MarketStore(':memory:');
  const [bar] = parseCsv(csv([row(base)]));
  try {
    store.putBars('demo:BTCUSDT', '5m', [bar]);
    store.putBars('import:BTCUSDT', '5m', [{ ...bar, close: 18 }]);
    store.putBars('import:BTCUSDT', '15m', [{ ...bar, close: 19 }]);
    assert.equal(store.bars('demo:BTCUSDT', '5m')[0].close, 12);
    assert.equal(store.bars('import:BTCUSDT', '5m')[0].close, 18);
    assert.equal(store.bars('import:BTCUSDT', '15m')[0].close, 19);
    assert.equal(store.bars('import:ETHUSDT', '5m').length, 0);
  } finally {
    store.close();
  }
});
