import { bucketStart, readBar } from './candles.ts';
import { shiftBucket, type Bar, type Interval, type SymbolName } from './model.ts';

export type KlineUpdate = { bar: Bar; eventTime: number; lastTrade: number; trades: number; closed: boolean };
type Options = {
  symbol: SymbolName;
  interval: Interval;
  group?: Interval;
  last?: number;
  previous?: KlineUpdate;
  recover(start: number, before: number): Promise<Bar[]>;
  publish(update: KlineUpdate, history: Bar[]): void;
  status(state: 'connecting' | 'reconnecting' | 'online', error?: string): void;
};

function decode(data: unknown, symbol: SymbolName, interval: Interval): KlineUpdate | undefined {
  if (typeof data !== 'string' || data.length > 16_384) return;
  try {
    const { e, s, E, k } = JSON.parse(data);
    if (e !== 'kline' || s !== symbol || k?.s !== symbol || k.i !== interval
        || !Number.isSafeInteger(E) || !Number.isSafeInteger(k.t) || k.t <= 0 || E < k.t
        || k.T !== shiftBucket(k.t,interval) - 1 || bucketStart(k.t, interval) !== k.t
        || !Number.isSafeInteger(k.L) || k.L < -1 || !Number.isSafeInteger(k.n) || k.n < 0
        || typeof k.x !== 'boolean') return;
    const bar = readBar([k.t, k.o, k.h, k.l, k.c, k.v]);
    if (bar.timestamp !== k.t) return;
    return { bar, eventTime: E, lastTrade: k.L, trades: k.n, closed: k.x };
  } catch {
    return undefined;
  }
}

function newer(next: KlineUpdate, previous: KlineUpdate): boolean {
  if (previous.closed || next.trades < previous.trades || next.lastTrade < previous.lastTrade
      || next.bar.volume < previous.bar.volume) return false;
  return next.trades > previous.trades || next.lastTrade > previous.lastTrade
    || next.eventTime > previous.eventTime || (next.closed && next.eventTime === previous.eventTime);
}

function sameSnapshot(a: KlineUpdate, b: KlineUpdate): boolean {
  return a.closed === b.closed && a.bar.open === b.bar.open && a.bar.close === b.bar.close
    && a.bar.high === b.bar.high && a.bar.low === b.bar.low && a.bar.volume === b.bar.volume;
}

export function connectBinanceCandles({ symbol, interval, group=interval, last, previous, recover, publish, status }: Options): () => void {
  const url = `wss://fstream.binance.com/market/ws/${encodeURIComponent(symbol.toLowerCase())}@kline_${interval}`;
  let connection: WebSocket | undefined;
  let handshake: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let stopped = false;

  function disconnect() {
    clearTimeout(handshake);
    const socket = connection;
    connection = undefined;
    socket?.close();
  }

  function reconnect(error: string) {
    disconnect();
    status('reconnecting', error);
    const delay = Math.min(30_000, 500 * 2 ** Math.min(attempts++, 6) + Math.random() * 250);
    retry = setTimeout(open, delay);
  }

  function open() {
    let socket: WebSocket;
    try { socket = new WebSocket(url); }
    catch {
      reconnect('Не удалось подключиться к потоку Binance Futures.');
      return;
    }
    connection = socket;
    const queue = new Map<number, KlineUpdate>();
    let draining = false;
    let online = false;
    const failed = () => {
      if (connection === socket) reconnect('Соединение с потоком Binance Futures прервано.');
    };
    handshake = setTimeout(failed, 12_000);
    socket.addEventListener('open', () => {
      if (connection === socket) clearTimeout(handshake);
    });
    socket.addEventListener('close', failed);
    socket.addEventListener('error', failed);
    socket.addEventListener('message', event => {
      if (connection !== socket) return;
      const update = decode(event.data, symbol, interval);
      if (!update || (last !== undefined && update.bar.timestamp < last)) return;
      const time = update.bar.timestamp;
      const queued = queue.get(time);
      if (!queued || newer(update, queued)) queue.set(time, update);
      if (!draining) void drain();
    });

    async function drain() {
      draining = true;
      try {
        while (connection === socket && queue.size) {
          const time = Math.min(...queue.keys());
          const boundary = last === undefined ? bucketStart(time,group) : previous?.closed ? shiftBucket(last,interval) : last;
          const history = time > boundary ? await recover(boundary, time) : [];
          if (connection !== socket) return;
          // A newer snapshot for this candle may have arrived while REST was in flight.
          const update = queue.get(time)!;
          queue.delete(time);
          const advances = time !== last || !previous || newer(update, previous);
          if (!advances || (time === last && previous && sameSnapshot(update, previous))) {
            if (advances) previous = update;
            if (!online) status('online');
          } else {
            publish(update, history);
            last = time;
            previous = update;
          }
          attempts = 0;
          online = true;
          for (const queued of queue.keys()) if (queued < time) queue.delete(queued);
        }
      } catch (error) {
        if (connection === socket) reconnect(error instanceof Error ? error.message : 'Не удалось восстановить историю свечей.');
      } finally {
        draining = false;
      }
    }
  }

  status('connecting');
  open();
  return () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(retry);
    disconnect();
  };
}
