import { bucketStart, readBar } from './candles.ts';
import { exchangePeriod } from './spot-markets.ts';
import { SOURCE_LABELS, type SpotSource } from './model.ts';
import { shiftBucket, type Bar, type Interval, type SymbolName } from './model.ts';

export type KlineUpdate = { bar: Bar; eventTime: number; lastTrade: number; trades: number; closed: boolean };
type Options = {
  spot?: SpotSource;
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

export function candleStream(symbol:SymbolName, interval:Interval, spot?:SpotSource) {
  const bybit = spot==='bybit-spot';
  const okx = spot==='okx-spot';
  const period = spot && exchangePeriod(spot,interval);
  const topic = 'kline.'+period+'.'+symbol;
  const channel = 'candle'+period;
  const instId = symbol.replace(/USDT$/, '-USDT');
  const path = encodeURIComponent(symbol.toLowerCase())+'@kline_'+interval;
  const url = bybit ? 'wss://stream.bybit.com/v5/public/spot' : okx ? 'wss://ws.okx.com/ws/v5/business'
    : (spot ? 'wss://data-stream.binance.vision/ws/' : 'wss://fstream.binance.com/market/ws/')+path;
  const subscribe = bybit || okx ? JSON.stringify({op:'subscribe',args:bybit?[topic]:[{channel,instId}]}) : undefined;
  const ping = bybit ? '{"op":"ping"}' : okx ? 'ping' : undefined;
  function parse(data:unknown):KlineUpdate|undefined {
    if (!subscribe) return decode(data,symbol,interval);
    if (typeof data!=='string'||data.length>16384) return;
    try {
      const m=JSON.parse(data);
      if (m.success===false || m.event==='error') throw new Error('Subscription rejected');
      const k=m.data?.[0];
      if (!k || (bybit ? m.topic!==topic || String(k.interval)!==period || typeof k.confirm!=='boolean'
        : m.arg?.channel!==channel || m.arg?.instId!==instId || !Array.isArray(k) || !['0','1'].includes(k[8]))) return;
      const bar=readBar(bybit?[k.start,k.open,k.high,k.low,k.close,k.volume]:k.slice(0,6));
      const eventTime=bybit?m.ts:Date.now();
      if (!Number.isSafeInteger(eventTime) || bar.timestamp<=0 || bucketStart(bar.timestamp,interval)!==bar.timestamp
        || (bybit && (eventTime<bar.timestamp || k.end!==shiftBucket(bar.timestamp,interval)-1))) return;
      return {bar,eventTime,closed:bybit?k.confirm:k[8]==='1',lastTrade:0,trades:0};
    } catch (e) {
      if (e instanceof Error && e.message==='Subscription rejected') throw e;
      return;
    }
  }
  return {url,subscribe,ping,parse};
}

export function connectBinanceCandles({ symbol, interval, spot, group=interval, last, previous, recover, publish, status }: Options): () => void {
  const {url,subscribe,ping,parse}=candleStream(symbol,interval,spot);
  const label=SOURCE_LABELS[spot??'binance'];
  let heartbeat:ReturnType<typeof setInterval>|undefined;
  let connection: WebSocket | undefined;
  let handshake: ReturnType<typeof setTimeout> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let stopped = false;

  function disconnect() {
    clearInterval(heartbeat);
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
      reconnect('Не удалось подключиться к потоку '+label+'.');
      return;
    }
    connection = socket;
    const queue = new Map<number, KlineUpdate>();
    let draining = false;
    let online = false;
    const failed = () => {
      if (connection === socket) reconnect('Соединение с потоком '+label+' прервано.');
    };
    handshake = setTimeout(failed, 12_000);
    socket.addEventListener('open', () => {
      if (connection !== socket) return;
      clearTimeout(handshake);
      if (ping && subscribe) {
        try { socket.send(subscribe); } catch { failed(); return; }
        heartbeat=setInterval(()=>{
          if (connection===socket) try { socket.send(ping); } catch { failed(); }
        },18000);
        handshake=setTimeout(failed,45000);
      }
    });
    socket.addEventListener('close', failed);
    socket.addEventListener('error', failed);
    socket.addEventListener('message', event => {
      if (connection !== socket) return;
      if (ping) {
        clearTimeout(handshake);
        handshake=setTimeout(failed,45000);
      }
      let update:KlineUpdate|undefined;
      try { update=parse(event.data); } catch { failed(); return; }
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
