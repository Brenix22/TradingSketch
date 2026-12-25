import {watchPrices} from './watch-prices.ts';
import {marketNetwork} from './market-network.ts';
import { readFile, stat } from 'node:fs/promises';
import { validDrawingSettings } from './drawing-settings.ts';
import { parentPort, workerData } from 'node:worker_threads';
import { binanceBars, binanceCatalog } from './binance.ts';
import { spotBars, spotCatalog, spotPageSize } from './spot-markets.ts';
import { connectBinanceCandles, type KlineUpdate } from './binance-live.ts';
import { calculatePosition, isPositionKind, normalizePositionAnchors, positionSpec } from './position.ts';
import { aggregate, composedLimit, bucketStart, coarserIntervals, demoCandles, MarketStore, parseCsv, validateInterval } from './data.ts';
import {
  SYMBOLS, DETAILS, DRAWING_ANCHORS, sourceInterval, shiftBucket, isInterval, fitsInside, DURATIONS, TOOLS, candleCacheKey, instrumentParts, minimumDrawingAnchors, type Drawing, type Instrument, type Interval,
  PRIMARY_SPOT_SYMBOLS, SOURCE_LABELS, SPOT_SOURCES, isKnownSymbol, isSpotSource, isSpotSymbol, registerContracts, registerSpotMarkets,
  type ContractInfo, type Bar, type CandleKey, type DrawingBatch, type LiveCandleEvent,
  type Page, type PageRequest, type Series, type Source, type SpotMarket, type SpotSource, type SymbolName
} from './model.ts';

export type WorkerRequest =
  | { op:'cancel-loads'; slot:number }
  | { op: 'bars'; slot?:number; request: PageRequest }
  | { op: 'refresh'; slot?:number; request: Series }
  | { op: 'live-start'; id: number; request: Series; last?: number; slot?: number }
  | { op: 'live-stop'; id: number }
  | { op: 'catalog' }
  | { op: 'spot-catalog'; source: SpotSource }
  | { op: 'quotes'; symbols?: SymbolName[]; source?: Source }
  | { op: 'backfill'; request: Series }
  | { op: 'import'; request: Series; filename: string }
  | { op: 'drawings'; instrument: Instrument }
  | { op: 'save'; instrument: Instrument; drawing: Drawing }
  | { op: 'remove'; instrument: Instrument; id: string }
  | { op: 'apply-drawings'; instrument: Instrument; batch: DrawingBatch };

const network=marketNetwork();
const prices=watchPrices();
const consumers=new Map<number,AbortController>();
const localPageSize = 1200;
const remotePageSize = 1000;
const store = new MarketStore(workerData as string);
registerContracts(store.contracts());
for (const source of SPOT_SOURCES) registerSpotMarkets(store.spotMarkets(source));
let catalogFreshUntil = 0;
let loadingCatalog: Promise<ContractInfo[]> | undefined;
async function refreshCatalog(): Promise<ContractInfo[]> {
  let items: ContractInfo[];
  try { items = await binanceCatalog(network.get); }
  catch (error) {
    const cached = store.contracts(true);
    if (!cached.length) throw error;
    return cached;
  }
  store.putContracts(items);
  registerContracts(items);
  catalogFreshUntil = Date.now() + 15 * 60_000;
  return items;
}
const spotCatalogTimes = new Map<SpotSource,number>();
const loadingSpotCatalogs = new Map<SpotSource,Promise<SpotMarket[]>>();
async function refreshSpotCatalog(source: SpotSource): Promise<SpotMarket[]> {
  let items: SpotMarket[];
  try { items = await spotCatalog(source,network.get); }
  catch (error) {
    const cached = store.spotMarkets(source,true);
    if (!cached.length) throw error;
    return cached;
  }
  store.putSpotMarkets(source,items);
  registerSpotMarkets(items);
  spotCatalogTimes.set(source,Date.now()+15*60_000);
  return items;
}

function getSpotCatalog(source: SpotSource): Promise<SpotMarket[]> {
  if ((spotCatalogTimes.get(source) ?? 0) > Date.now()) return Promise.resolve(store.spotMarkets(source,true));
  let pending = loadingSpotCatalogs.get(source);
  if (!pending) {
    pending = refreshSpotCatalog(source).finally(() => loadingSpotCatalogs.delete(source));
    loadingSpotCatalogs.set(source,pending);
  }
  return pending;
}
const importedAggregations = new Map<string, { bars: Bar[]; incomplete: number }>();
const backfilling = new Set<string>();
type RequestGroup = { next: number; pending: number; observed: Map<number, { order: number; bar: Bar }> };
const remoteRequests = new Map<string, RequestGroup>();
const streamedCandles = new Map<string, Map<number, KlineUpdate>>();
// A layout may contain several charts of one market and interval. Share the
// upstream socket and database writes, but keep independent consumer lifetimes.
type LiveFeed = { clients: Map<number, number>; stop():void };
const liveFeeds = new Map<string, LiveFeed>();
function detachLive(matches:(slot:number,id:number)=>boolean) {
  for (const [key,feed] of liveFeeds) {
    for (const [slot,id] of feed.clients) if (matches(slot,id)) feed.clients.delete(slot);
    if (!feed.clients.size) { liveFeeds.delete(key); feed.stop(); }
  }
}

function validatedSeries(request: Series) {
  if (!isInterval(request.interval)) throw new Error('Unknown timeframe.');
  return instrumentParts(request.instrument);
}

function importedPage(instrument: Instrument, interval: Interval, capacity: number, before?: number): Page | undefined {
  const key = `${instrument}:${interval}`;
  let cached = importedAggregations.get(key);
  if (!cached) {
    const finer = store.storedIntervals(instrument)
      .filter(candidate => candidate !== interval && fitsInside(candidate,interval))
      .sort((a,b)=>DURATIONS[a]-DURATIONS[b]);
    if (!finer.length) return undefined;
    // A 10m and a 15m file can both feed an hour, but cannot be folded into
    // one another. Prefer direct, coarser rows and never double-count overlaps.
    const sources = [...finer,interval].reverse().map(k=>({
      interval:k, rows:new Map(store.bars(instrument,k).map(bar=>[bar.timestamp,bar]))
    }));
    const starts = new Set<number>();
    for (const source of sources) for (const t of source.rows.keys()) starts.add(bucketStart(t,interval));
    const bars:Bar[]=[];
    for (const start of [...starts].sort((a,b)=>a-b)) {
      const end=shiftBucket(start,interval);
      const parts:Bar[]=[];
      let t=start;
      while(t<end) {
        const source=sources.find(s=>s.rows.has(t));
        if (!source) break;
        parts.push(source.rows.get(t)!);
        t=shiftBucket(t,source.interval);
      }
      if(t===end) bars.push(aggregate(parts,interval)[0]);
    }
    cached={bars,incomplete:starts.size-bars.length};
    importedAggregations.set(key, cached);
  }
  const { bars: candles, incomplete } = cached;
  const after = before === undefined ? -1 : candles.findIndex(bar => bar.timestamp >= before);
  const end = after < 0 ? candles.length : after;
  return {
    bars: candles.slice(Math.max(0, end - capacity), end), more: end > capacity,
    ...(incomplete ? { error: `Omitted ${incomplete} incomplete ${interval} ${incomplete === 1 ? 'candle' : 'candles'} from CSV history. Import the missing source candles or a complete ${interval} file.` } : {})
  };
}

async function loadRemote(candleKey: CandleKey, symbol: SymbolName, interval: Interval,
  query: Parameters<typeof binanceBars>[2], validate?: (rows: Bar[]) => void, recoveredBefore = 0, spot?: SpotSource): Promise<Bar[]> {
  const key = `${candleKey}:${interval}`;
  const group: RequestGroup = remoteRequests.get(key) ?? { next: 0, pending: 0, observed: new Map() };
  remoteRequests.set(key, group);
  const order = ++group.next;
  group.pending++;
  try {
    const rows = spot ? await spotBars(spot,symbol,interval,query,network.get)
      : (await binanceBars(symbol, interval, query,network.get)).filter(bar => bar.timestamp >= bucketStart(DETAILS[symbol].start,interval));
    validate?.(rows);
    const updates: Bar[] = [];
    const streamed = streamedCandles.get(key);
    const closedBefore = Math.max(recoveredBefore, rows.at(-1)?.timestamp ?? 0);
    const result = rows.map(bar => {
      const newer = group.observed.get(bar.timestamp);
      if (newer && newer.order > order) return newer.bar;
      const live = streamed?.get(bar.timestamp);
      // The active stream owns its snapshots. A recovery request can finalize a previous
      // bucket only after the stream sees a later one, and REST must have caught up.
      if (live && (live.closed || bar.timestamp >= closedBefore
          || (!recoveredBefore && liveFeeds.has(key))
          || bar.volume < live.bar.volume || bar.high < live.bar.high || bar.low > live.bar.low)) return live.bar;
      updates.push(bar);
      return bar;
    });
    store.putBars(candleKey, interval, updates);
    for (const bar of updates) streamed?.delete(bar.timestamp);
    // Keep write ordering only while requests overlap. A later request can still correct a completed candle.
    if (group.pending > 1) for (const bar of updates) group.observed.set(bar.timestamp, { order, bar });
    const current=result.at(-1);
    if (!query.before && current && current.timestamp===bucketStart(Date.now(),interval))
      prices.observe(spot??'binance',symbol,current.close,interval==='1d'?current.open:undefined);
    return result;
  } finally {
    group.pending--;
    if (group.pending === 0) remoteRequests.delete(key);
  }
}

function startLive(id: number, request: Series, last?: number, slot=0): void {
  const [source, symbol] = validatedSeries(request);
  const { interval } = request;
  const boundary = bucketStart(DETAILS[symbol].start, interval);
  if (source !== 'binance' || !Number.isSafeInteger(id) || id < 1
      || (last !== undefined && (!Number.isSafeInteger(last) || last < boundary || bucketStart(last, interval) !== last))) {
    throw new Error('Invalid live candle subscription.');
  }
  if (!Number.isInteger(slot) || slot < 0 || slot > 16) throw new Error('Invalid chart slot.');
  detachLive(current => current === slot);
  const candleKey = candleCacheKey(request.instrument);
  const key = `${candleKey}:${interval}`;
  const shared = liveFeeds.get(key);
  if (shared) {
    shared.clients.set(slot,id);
    return;
  }
  const clients = new Map([[slot,id]]);
  const streamed = streamedCandles.get(key) ?? new Map<number, KlineUpdate>();
  streamedCandles.set(key, streamed);
  const send = (event: LiveCandleEvent) => {
    for (const client of clients.values()) parentPort!.postMessage({live:{ ...event, id:client }});
  };
  const base = sourceInterval(interval);
  const parts = new Map<number,Bar>();
  const stop = connectBinanceCandles({
    symbol, interval:base, group:interval, last,
    previous: last === undefined || base!==interval ? undefined : streamed.get(last),
    async recover(start, before) {
      const history: Bar[] = [];
      for (let cursor = start; cursor < before;) {
        const rows = await loadRemote(candleKey, symbol, base, { limit:remotePageSize, start: cursor, before }, undefined, before);
        history.push(...rows);
        if (rows.length < remotePageSize) break;
        cursor = shiftBucket(rows.at(-1)!.timestamp,base);
        if (!clients.size) break;
      }
      return history;
    },
    publish(update, history) {
      if (base!==interval) {
        for (const row of history) parts.set(row.timestamp,row);
        parts.set(update.bar.timestamp,update.bar);
        const rows=[...parts.values()].sort((a,b)=>a.timestamp-b.timestamp);
        const grouped=aggregate(rows,interval);
        const current=grouped.pop()!;
        // A snapshot replaces its base candle, including its cumulative volume.
        for (let t=current.timestamp;t<update.bar.timestamp;t=shiftBucket(t,base)) {
          if (!parts.has(t)) throw Error('Нет данных для начала свечи.');
        }
        history=grouped.filter(bar=>{
          for(let t=bar.timestamp;t<shiftBucket(bar.timestamp,interval);t=shiftBucket(t,base)) if(!parts.has(t)) return false;
          return true;
        });
        store.putBars(candleKey,interval,history);
        for (const t of parts.keys()) if (t<current.timestamp) parts.delete(t);
        update={...update,bar:current,closed:update.closed && shiftBucket(update.bar.timestamp,base)===shiftBucket(current.timestamp,interval)};
      }
      const { bar } = update;
      if (bar.timestamp < boundary) return;
      store.putBars(candleKey, interval, [bar]);
      if (bar.timestamp===bucketStart(Date.now(),interval))
        prices.observe('binance',symbol,bar.close,interval==='1d'?bar.open:undefined);
      streamed.set(bar.timestamp, update);
      // Requests in flight also keep their own per-timestamp write ordering.
      if (streamed.size > 2) streamed.delete(streamed.keys().next().value!);
      const group = remoteRequests.get(key);
      if (group) group.observed.set(bar.timestamp, { order: ++group.next, bar });
      send({ id, history, current: bar });
    },
    status: (state, error) => send({ id, state, error })
  });
  liveFeeds.set(key, { clients, stop });
}

function contiguousTail(rows: Bar[], interval: Interval, before?: number): Bar[] {
  const last = rows.at(-1);
  if (!last || (before !== undefined && last.timestamp !== bucketStart(before - 1, interval))) return [];
  let start = rows.length - 1;
  while (start > 0 && rows[start].timestamp === shiftBucket(rows[start - 1].timestamp,interval)) start--;
  return rows.slice(start);
}

async function getPage({ instrument, interval, before }: PageRequest): Promise<Page> {
  const [source, symbol] = validatedSeries({ instrument, interval });
  if (before !== undefined && (!Number.isSafeInteger(before) || before <= 0)) throw new Error('Invalid history boundary.');
  if (isSpotSource(source)) return getSpotPage(source,symbol,candleCacheKey(instrument),interval,before);
  const capacity = source === 'binance' ? composedLimit(remotePageSize,interval) : localPageSize;
  if (source === 'import') {
    const derived = importedPage(instrument, interval, capacity, before);
    if (derived) return derived;
  }
  const candleKey = candleCacheKey(instrument);
  if (source !== 'binance') {
    let bars = store.bars(candleKey, interval, capacity + 1, before);
    if (source === 'demo' && before === undefined && bars.length === 0) {
      store.putBars(instrument, interval, demoCandles(symbol, interval));
      bars = store.bars(instrument, interval, capacity + 1);
    }
    return { bars: bars.slice(-capacity), more: bars.length > capacity };
  }

  const start = DETAILS[symbol].start;
  const boundary = bucketStart(start, interval);
  const readCache = () => store.bars(candleKey, interval, capacity + 1, before)
    .filter(bar => bar.timestamp >= boundary && bucketStart(bar.timestamp, interval) === bar.timestamp);
  let bars = readCache();
  const cacheTail = contiguousTail(bars, interval, before);
  const cacheReachesStart = bars.length > 0 && bars[0].timestamp <= boundary;
  const needsNetwork = before === undefined || (before > boundary && ((bars.length < capacity && !cacheReachesStart) ||
    cacheTail.length !== bars.length));
  const mayHaveOlder = (rows: Bar[]) => (rows[0]?.timestamp ?? before ?? boundary) > boundary;
  let error: string | undefined;
  if (needsNetwork) {
    try {
      const loaded = await loadRemote(candleKey, symbol, interval, { limit: capacity, before });
      if (loaded.length === 0) throw new Error('Binance Futures returned no candles. Showing any available cache.');
      // Display the trailing contiguous segment. Advancing the cursor past a gap would make it unreachable.
      bars = readCache();
      const tail = contiguousTail(bars, interval, before).slice(-capacity);
      if (tail.length < Math.min(bars.length, capacity)) error = 'Binance Futures history has a gap. Retry from the same range.';
      return { bars: tail, more: mayHaveOlder(tail), earliest: start, error };
    } catch (failure) {
      error = (failure as Error).message;
    }
  }
  // Another in-flight request may have refreshed the cache since we began waiting for the network.
  if (error) bars = readCache();
  const tail = (error ? contiguousTail(bars, interval, before) : cacheTail).slice(-capacity);
  return {
    bars: tail, more: mayHaveOlder(tail),
    earliest: start, error
  };
}

async function getSpotPage(source: SpotSource, symbol: SymbolName, key: CandleKey, interval: Interval, before?: number): Promise<Page> {
  const capacity = composedLimit(spotPageSize(source),interval,source);
  const cached = () => store.bars(key,interval,capacity+1,before);
  const prior = cached();
  if (before !== undefined && prior.length > capacity && contiguousTail(prior,interval,before).length === prior.length) {
    return {bars:prior.slice(-capacity),more:true};
  }
  try {
    const bars = await loadRemote(key,symbol,interval,{limit:capacity,before},undefined,0,source);
    if (!bars.length && before === undefined) throw new Error(`${SOURCE_LABELS[source]} не вернул свечи для ${symbol}.`);
    return {bars,more:bars.length === capacity};
  } catch (error) {
    return {bars:cached().slice(-capacity),more:true,error:(error as Error).message};
  }
}

async function backfill({ instrument, interval }: Series) {
  const [source, symbol] = validatedSeries({ instrument, interval });
  if (source !== 'binance') throw new Error('Choose Binance Futures to download history.');
  const candleKey = candleCacheKey(instrument);
  const key = `${candleKey}:${interval}`;
  if (backfilling.has(key)) throw new Error('History is already downloading.');
  const previous = store.historyProgress(candleKey, interval);
  const boundary = bucketStart(DETAILS[symbol].start, interval);
  // Older versions could mark a short page complete before it reached the listing.
  if (previous?.done && previous.before <= boundary) return previous;
  backfilling.add(key);
  try {
    const rows = await loadRemote(candleKey, symbol, interval, { limit: remotePageSize, before: previous?.before });
    const retained = contiguousTail(rows, interval, previous?.before);
    if (!retained.length) throw new Error('Binance Futures history is incomplete at this boundary. Retry to resume.');
    const before = retained[0].timestamp;
    const done = before <= boundary;
    store.saveHistoryProgress(candleKey, interval, before, done);
    return { before, done };
  } finally {
    backfilling.delete(key);
  }
}

function validateDrawing(drawing: Drawing, instrument: Instrument): void {
  if (!drawing || typeof drawing.id !== 'string' || drawing.id.length < 1 || drawing.id.length > 80
      || !TOOLS.includes(drawing.kind) || typeof drawing.text !== 'string'
      || !Array.isArray(drawing.anchors) || drawing.anchors.length > DRAWING_ANCHORS[drawing.kind]
      || drawing.anchors.length < minimumDrawingAnchors(drawing.kind)
      || drawing.anchors.some(point => !point || !Number.isSafeInteger(point.timestamp) || point.timestamp < 0
        || point.timestamp > 8.64e15 || !Number.isFinite(point.value))
      || (drawing.name !== undefined && (typeof drawing.name !== 'string' || drawing.name.length > 80))
      || (drawing.hidden !== undefined && typeof drawing.hidden !== 'boolean')
      || (drawing.layer !== undefined && (!Number.isSafeInteger(drawing.layer) || drawing.layer < 0 || drawing.layer >= Number.MAX_SAFE_INTEGER))
      || (drawing.crossingAlert !== undefined && (typeof drawing.crossingAlert !== 'boolean' ||
        !['level', 'horizontalRay', 'zone', 'longPosition', 'shortPosition'].includes(drawing.kind)))
      || (drawing.locked !== undefined && typeof drawing.locked !== 'boolean')) {
    throw new Error('Invalid drawing.');
  }
  const { style } = drawing;
  const isColor = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value);
  if (style !== undefined && (!style || ![style.stroke, style.fill, style.textColor].every(isColor)
      || !Number.isFinite(style.width) || style.width < 1 || style.width > 8
      || !['solid', 'dashed', 'dotted'].includes(style.dash) || !Number.isFinite(style.fillOpacity)
      || style.fillOpacity < 0 || style.fillOpacity > 100
      || (style.fontSize !== undefined && (!Number.isInteger(style.fontSize) || style.fontSize < 8 || style.fontSize > 30))
      || (style.labels !== undefined && typeof style.labels !== 'boolean')
      || (style.riskColor !== undefined && !isColor(style.riskColor))
      || (style.rewardColor !== undefined && !isColor(style.rewardColor)) || !validDrawingSettings(style))) {
    throw new Error('Invalid drawing style.');
  }
  if (isPositionKind(drawing.kind)) {
    if (!drawing.position) throw new Error('Position settings are required.');
    const spec = positionSpec(instrument);
    const normalized = normalizePositionAnchors(drawing.kind, drawing.anchors, spec);
    if (!normalized.every((anchor, index) => anchor.timestamp === drawing.anchors[index].timestamp && anchor.value === drawing.anchors[index].value)) {
      throw new Error('Position levels must align with the instrument tick and time span.');
    }
    calculatePosition(drawing.kind, normalized, drawing.position, spec);
  } else if (drawing.position !== undefined) {
    throw new Error('Position settings require a Long Position or Short Position drawing.');
  }
}

async function execute(message: WorkerRequest) {
  switch (message.op) {
    case 'bars': return getPage(message.request);
    case 'live-start': return startLive(message.id, message.request, message.last, message.slot);
    case 'live-stop':
      detachLive((_,id)=>id===message.id);
      return;
    case 'catalog':
      if (Date.now() < catalogFreshUntil) return store.contracts(true);
      loadingCatalog ??= refreshCatalog().finally(() => { loadingCatalog = undefined; });
      return loadingCatalog;
    case 'spot-catalog':
      if (!isSpotSource(message.source)) throw new Error('Unknown spot exchange.');
      return getSpotCatalog(message.source);
    case 'quotes':
      if (message.source !== undefined && message.source !== 'binance' && !isSpotSource(message.source)) throw new Error('Unknown quote source.');
      if (message.symbols !== undefined && (!Array.isArray(message.symbols) ||
          !message.symbols.every(isSpotSource(message.source) ? isSpotSymbol : isKnownSymbol))) {
        throw new Error('Unknown instrument.');
      }
      const source=message.source??'binance';
      return prices.quotes(source,message.symbols??(isSpotSource(source)?PRIMARY_SPOT_SYMBOLS:SYMBOLS),async(symbol,start)=>{
        const query={limit:1,start};
        const bars=isSpotSource(source)?await spotBars(source,symbol,'1d',query,network.get)
          :await binanceBars(symbol,'1d',query,network.get);
        return bars.at(-1);
      });
    case 'backfill': return backfill(message.request);
    case 'refresh': {
      const [source, symbol] = validatedSeries(message.request);
      if (isSpotSource(source)) {
        const { instrument, interval } = message.request;
        const key = candleCacheKey(instrument);
        const latest = store.bars(key,interval,1).at(-1)?.timestamp;
        return loadRemote(key,symbol,interval,{limit:spotPageSize(source),start:latest},rows => {
          if (!rows.length) throw new Error(`${SOURCE_LABELS[source]} не вернул текущие свечи.`);
        },0,source);
      }
      if (source !== 'binance') return [];
      const { instrument, interval } = message.request;
      const candleKey = candleCacheKey(instrument);
      const latest = store.bars(candleKey, interval, 2).reverse().find(bar => bucketStart(bar.timestamp, interval) === bar.timestamp)?.timestamp;
      return loadRemote(candleKey, symbol, interval, { limit: latest === undefined ? 2 : remotePageSize, start: latest }, rows => {
        if (!rows.length) throw new Error('Binance Futures returned no candles. Showing last available data.');
        if (contiguousTail(rows, interval).length !== rows.length
            || (latest !== undefined && rows[0].timestamp > shiftBucket(latest,interval))) {
          throw new Error('Binance Futures returned an incomplete live span. Showing last available data.');
        }
      });
    }
    case 'import': {
      const [, symbol] = validatedSeries(message.request);
      const { interval } = message.request;
      const { size } = await stat(message.filename);
      if (size > 100 * 1024 * 1024) throw new Error('Choose a CSV smaller than 100 MB.');
      const rows = parseCsv(await readFile(message.filename, 'utf8'));
      validateInterval(rows, interval);
      const instrument = `import:${symbol}` as const;
      store.putBars(instrument, interval, rows);
      for (const key of importedAggregations.keys()) {
        if (key.startsWith(`${instrument}:`)) importedAggregations.delete(key);
      }
      // Derive missing coarser intervals at read time from the nearest imported resolution.
      return { count: rows.length, intervals: [interval, ...coarserIntervals(interval)] };
    }
    case 'drawings': instrumentParts(message.instrument); return store.drawings(message.instrument);
    case 'save':
      instrumentParts(message.instrument);
      validateDrawing(message.drawing, message.instrument);
      return store.saveDrawing(message.instrument, message.drawing);
    case 'remove':
      instrumentParts(message.instrument);
      if (typeof message.id !== 'string' || message.id.length > 80) throw new Error('Invalid drawing ID.');
      return store.removeDrawing(message.instrument, message.id);
    case 'apply-drawings': {
      const { instrument, batch } = message;
      instrumentParts(instrument);
      if (!batch || !Array.isArray(batch.upserts) || !Array.isArray(batch.removals)) throw new Error('Invalid drawing batch.');
      for (const drawing of batch.upserts) validateDrawing(drawing, instrument);
      for (const id of batch.removals) {
        if (typeof id !== 'string' || !id.length || id.length > 80) throw new Error('Invalid drawing ID.');
      }
      const ids = new Set([...batch.upserts.map(drawing => drawing.id), ...batch.removals]);
      if (ids.size !== batch.upserts.length + batch.removals.length) throw new Error('Invalid drawing batch.');
      return store.applyDrawings(instrument, batch);
    }
  }
}

parentPort!.on('message', async ({ id, message }: { id: number; message: WorkerRequest }) => {
  try {
    const slot = 'slot' in message ? message.slot : undefined;
    if (slot!==undefined && (!Number.isInteger(slot)||slot<0||slot>17)) throw Error('Invalid load slot.');
    if (message.op==='cancel-loads') {
      consumers.get(message.slot)?.abort();
      consumers.delete(message.slot);
      parentPort!.postMessage({id});
      return;
    }
    const scoped=message.op==='bars'||message.op==='refresh';
    let signal:AbortSignal|undefined;
    if (scoped && slot!==undefined) {
      const owner=consumers.get(slot)??new AbortController();
      consumers.set(slot,owner);
      signal=owner.signal;
    }
    const priority=scoped ? (slot && slot!==17 ? 1 : 0) : message.op==='live-start'?0:message.op==='backfill'?3:message.op==='quotes'?2:1;
    const result = await network.withClient({priority,signal},()=>execute(message));
    parentPort!.postMessage({ id, result });
  } catch (error) {
    parentPort!.postMessage({ id, error: (error as Error).message });
  }
});
