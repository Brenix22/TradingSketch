import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Worker } from 'node:worker_threads';
import { bucketStart } from '../src/data.ts';
import { DURATIONS, INTERVALS, SYMBOLS, sourceInterval, shiftBucket, type Bar, type Interval, type Series, type SymbolName } from '../src/model.ts';

const start = Date.UTC(2026, 10, 23);
const step = DURATIONS['5m'];
const series = { instrument: 'binance:BTCUSDT', interval: '5m' } as const;

function frame(symbol: SymbolName, interval: Interval, time: number, close: number, trades: number, closed = false) {
  return JSON.stringify({ e: 'kline', s: symbol, E: time + trades + (closed ? DURATIONS[interval] : 0), k: {
    t: time, T: shiftBucket(time,interval) - 1, s: symbol, i: interval, L: trades + 100, n: trades,
    o: '100', h: String(Math.max(100, close)), l: String(Math.min(100, close)),
    c: String(close), v: String(trades * 2), x: closed
  } });
}

type Event = { url?: string; closed?: number; rest?: string; id?: number; result?: unknown; error?: string;
  live?: { id: number; state?: string; history?: Bar[]; current?: Bar } };

async function fixture(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'analogue-live-'));
  const moduleUrl = new URL('../src/worker.ts', import.meta.url).href;
  const script = `
    import { parentPort } from 'node:worker_threads';
    const sockets = [];
    globalThis.WebSocket = class extends EventTarget {
      constructor(url) {
        super();
        this.id = sockets.push(this) - 1;
        this.readyState = 1;
        parentPort.postMessage({ url });
        queueMicrotask(() => this.dispatchEvent(new Event('open')));
      }
      close() {
        if (this.readyState === 3) return;
        this.readyState = 3;
        parentPort.postMessage({ closed: this.id });
        this.dispatchEvent(new Event('close'));
      }
    };
    const requests = [];
    globalThis.fetch = async input => {
      const url = new URL(String(input));
      parentPort.postMessage({ rest: url.search });
      return new Promise(resolve => requests.push(resolve));
    };
    parentPort.on('message', ({ socket, frame, response, requestIndex }) => {
      if (frame !== undefined) sockets[socket].dispatchEvent(new MessageEvent('message', { data: frame }));
      else if (socket !== undefined) sockets[socket].close();
      if (response !== undefined) requests[requestIndex](Response.json(response));
    });
    await import(${JSON.stringify(moduleUrl)});
  `;
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(script)}`), {
    workerData: join(folder, 'market.sqlite')
  });
  t.after(async () => {
    await worker.terminate();
    for (const suffix of ['', '-shm', '-wal']) await rm(join(folder, 'market.sqlite' + suffix), { force: true });
    await rmdir(folder);
  });
  const events: Event[] = [];
  worker.on('message', event => events.push(event));
  const wait = async (predicate: (event: Event) => boolean): Promise<Event> => {
    const signal = AbortSignal.timeout(6000);
    for (;;) {
      const index = events.findIndex(predicate);
      if (index >= 0) return events.splice(index, 1)[0];
      await once(worker, 'message', { signal });
    }
  };
  let requestId = 0;
  const run = async (message: object) => {
    const id = ++requestId;
    worker.postMessage({ id, message });
    const result = await wait(event => event.id === id);
    if (result.error) throw new Error(result.error);
    return result.result;
  };
  return { worker, wait, run, events,
    connect: async (id: number, request: Series, last?: number) => {
      await run({ op: 'live-start', id, request, last });
      return wait(event => Boolean(event.url));
    },
    frame: (socket: number, data: string) => worker.postMessage({ socket, frame: data }),
    update: (id: number) => wait(event => event.live?.id === id && Boolean(event.live.current)).then(event => event.live!),
    rest: (requestIndex: number, rows: unknown[]) => worker.postMessage({ requestIndex, response: rows })
  };
}

test('split panels share an upstream feed and keep their own live updates when the editor switches', async t => {
  const live=await fixture(t);
  await live.connect(1,series,start);
  await live.run({op:'live-start',id:2,slot:2,request:series,last:start});
  live.frame(0,frame('BTCUSDT','5m',start,110,2));
  assert.equal((await live.update(1)).current?.close,110);
  assert.equal((await live.update(2)).current?.close,110);
  assert.ok(!live.events.some(event=>event.url));
  await live.connect(3,{instrument:'binance:ETHUSDT',interval:'15m'});
  live.frame(0,frame('BTCUSDT','5m',start,112,3));
  live.frame(1,frame('ETHUSDT','15m',start,105,4));
  assert.equal((await live.update(2)).current?.close,112);
  assert.equal((await live.update(3)).current?.close,105);
  await live.run({op:'live-stop',id:2});
  live.frame(0,frame('BTCUSDT','5m',start,132,5));
  live.frame(1,frame('ETHUSDT','15m',start,107,6));
  assert.equal((await live.update(3)).current?.close,107);
  assert.ok(!live.events.some(event=>event.live?.current));
});

test('opens the public USD-M kline stream for all series and closes the previous connection', async t => {
  const live = await fixture(t);
  let id = 0;
  for (const symbol of SYMBOLS) for (const interval of INTERVALS) {
    const { url } = await live.connect(++id, { instrument: `binance:${symbol}`, interval });
    assert.equal(url, `wss://fstream.binance.com/market/ws/${symbol.toLowerCase()}@kline_${sourceInterval(interval)}`);
    const time = bucketStart(start, interval);
    live.frame(id - 1, frame(symbol, sourceInterval(interval), time, 101, 2));
    assert.deepEqual((await live.update(id)).current, { timestamp: time, open: 100, high: 101, low: 100, close: 101, volume: 4 });
    if (id > 1) await live.wait(event => event.closed === id - 2);
  }
  await live.run({ op: 'live-stop', id });
  await live.wait(event => event.closed === id - 1);
});

test('applies complete candle snapshots, rejects stale frames, and rolls over once per open time', async t => {
  const live = await fixture(t);
  await live.connect(1, series, start);
  live.frame(0, frame('ETHUSDT', '5m', start, 777, 60));
  live.frame(0, frame('BTCUSDT', '5m', start, 104, 7));
  assert.equal((await live.update(1)).current?.volume, 14);
  live.frame(0, frame('BTCUSDT', '5m', start, 102, 3));
  live.frame(0, frame('BTCUSDT', '5m', start, 105, 8, true));
  assert.equal((await live.update(1)).current?.close, 105);
  live.frame(0, frame('BTCUSDT', '5m', start, 700, 500));
  live.frame(0, frame('BTCUSDT', '5m', start + step, 106, 1));
  assert.equal((await live.update(1)).current?.timestamp, start + step);
  live.frame(0, frame('BTCUSDT', '5m', start + step, 106, 1));
  live.frame(0, frame('BTCUSDT', '5m', start + step, 108, 4));
  assert.equal((await live.update(1)).current?.volume, 8);
  assert.ok(live.events.every(event => !event.rest));
});

test('10m live candles seed a missing opening slice, replace snapshots and roll over once',async t=>{
  const live=await fixture(t);
  await live.connect(1,{...series,interval:'10m'});
  live.frame(0,frame('BTCUSDT','5m',start+step,102,2));
  const params=new URLSearchParams((await live.wait(e=>Boolean(e.rest))).rest);
  assert.equal(params.get('interval'),'5m');
  assert.equal(Number(params.get('startTime')),start);
  live.rest(0,[[start,99,111,90,100,30]]);
  assert.deepEqual((await live.update(1)).current,{timestamp:start,open:99,high:111,low:90,close:102,volume:34});
  live.frame(0,frame('BTCUSDT','5m',start+step,120,7,true));
  assert.deepEqual((await live.update(1)).current,{timestamp:start,open:99,high:120,low:90,close:120,volume:44});
  live.frame(0,frame('BTCUSDT','5m',start+2*step,101,1));
  const next=await live.update(1);
  assert.equal(next.current?.timestamp,start+2*step);
  assert.equal(next.current?.volume,2);
  assert.equal(next.history?.length,1);
  assert.equal(next.history?.[0].volume,44);
});

test('90m live history and cumulative snapshots produce one rollover without double-counting',async t=>{
  const live=await fixture(t);
  const halfHour=DURATIONS['30m'];
  await live.connect(1,{...series,interval:'90m'});
  live.frame(0,frame('BTCUSDT','30m',start+2*halfHour,104,4));
  const params=new URLSearchParams((await live.wait(e=>Boolean(e.rest))).rest);
  assert.equal(params.get('interval'),'30m');
  assert.equal(Number(params.get('startTime')),start);
  live.rest(0,[[start,97,103,91,101,12],[start+halfHour,101,108,95,100,14]]);
  assert.deepEqual((await live.update(1)).current,{timestamp:start,open:97,high:108,low:91,close:104,volume:34});
  live.frame(0,frame('BTCUSDT','30m',start+2*halfHour,109,6,true));
  assert.equal((await live.update(1)).current?.volume,38);
  live.frame(0,frame('BTCUSDT','30m',start+3*halfHour,102,2));
  const next=await live.update(1);
  assert.equal(next.current?.timestamp,start+3*halfHour);
  assert.deepEqual(next.history,[{timestamp:start,open:97,high:109,low:91,close:109,volume:38}]);
});

test('reconnect repairs missed candles before publishing the latest buffered snapshot', async t => {
  const live = await fixture(t);
  await live.connect(1, series, start);
  live.frame(0, frame('BTCUSDT', '5m', start, 102, 2));
  await live.update(1);
  live.worker.postMessage({ socket: 0 });
  await live.wait(event => event.live?.state === 'reconnecting');
  await live.wait(event => Boolean(event.url));
  live.frame(1, frame('BTCUSDT', '5m', start + 3 * step, 106, 1));
  const request = new URLSearchParams((await live.wait(event => Boolean(event.rest))).rest);
  assert.equal(Number(request.get('startTime')), start);
  assert.equal(Number(request.get('endTime')), start + 3 * step - 1);
  live.frame(1, frame('BTCUSDT', '5m', start + 3 * step, 108, 4));
  live.rest(0, [0, 1, 2].map(index => [start + index * step, '100', '130', '90', '110', '30']));
  const update = await live.update(1);
  assert.deepEqual(update.history?.map(bar => bar.timestamp), [start, start + step, start + 2 * step]);
  assert.equal(update.current?.close, 108);
});

test('late REST and obsolete subscriptions cannot overwrite the latest streamed bar or chart', async t => {
  const live = await fixture(t);
  await live.connect(1, series, start);
  const history = live.run({ op: 'bars', request: series });
  await live.wait(event => Boolean(event.rest));
  live.frame(0, frame('BTCUSDT', '5m', start, 115, 10, true));
  await live.update(1);
  live.rest(0, [[start, '100', '131', '90', '101', '1']]);
  assert.equal((await history as { bars: Bar[] }).bars.at(-1)?.close, 115);

  await live.connect(2, { instrument: 'binance:ETHUSDT', interval: '15m' });
  await live.run({ op: 'live-stop', id: 1 });
  live.frame(0, frame('BTCUSDT', '5m', start + step, 999, 33));
  live.frame(1, frame('ETHUSDT', '15m', start, 104, 4));
  assert.equal((await live.update(2)).current?.close, 104);
  assert.ok(live.events.every(event => event.live?.id !== 1 || !event.live.current));
});
