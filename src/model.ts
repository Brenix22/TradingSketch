import { addedDrawings, addedDrawingIds } from './drawing-catalog.ts';

function range<U extends 'm'|'h'|'d'|'w'|'M'>(unit:U, count:number) {
  return Array.from({length:count},(_,i)=>(i+1)+unit as `${number}${U}`);
}
export const INTERVALS = [
  ...range('m',59), ...range('h',23), ...range('d',31), ...range('w',12), ...range('M',12)
] as const;
export const SYMBOLS: readonly SymbolName[] = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'SPYUSDT', 'CLUSDT'];
export const SPOT_SOURCES = ['binance-spot', 'bybit-spot', 'okx-spot'] as const;
export const SOURCES = ['demo', 'binance', 'import', ...SPOT_SOURCES] as const;
export type Interval = typeof INTERVALS[number];
// Keep the familiar picker and existing saved visibility lists small. A custom
// interval is still a normal, validated series key throughout the application.
export const INTERVAL_LIMITS = {m:1440,h:24,d:365,w:52,M:12} as const;
export const SUPPORTED_INTERVALS: Interval[] = [
  ...range('m',INTERVAL_LIMITS.m-1).filter(k=>parseInt(k)%60!==0),
  ...range('h',INTERVAL_LIMITS.h-1), ...range('d',INTERVAL_LIMITS.d),
  ...range('w',INTERVAL_LIMITS.w), ...range('M',INTERVAL_LIMITS.M)
];
const supported = new Set<string>(SUPPORTED_INTERVALS);
export function isInterval(value:unknown):value is Interval {
  return typeof value==='string' && supported.has(value);
}
export type SymbolName = `${string}USDT`;
export type ContractInfo = { symbol: SymbolName; name: string; start: number; tickSize: number; quantityStep: number };
export type Source = typeof SOURCES[number];
export type Instrument = `${Source}:${SymbolName}`;
export type SpotSource = typeof SPOT_SOURCES[number];
export type SpotInstrument = `${SpotSource}:${SymbolName}`;
export type SpotMarket = { instrument: SpotInstrument; name: string; tickSize: number; quantityStep: number };
export type CandleKey = Instrument | `binance-futures:${SymbolName}`;
export const SOURCE_LABELS: Record<Source,string> = {
  demo:'Демоданные', import:'CSV', binance:'Binance Futures',
  'binance-spot':'Binance Spot', 'bybit-spot':'Bybit Spot', 'okx-spot':'OKX Spot'
};
export const marketLabel = (source: Source): string => source === 'demo' ? 'Демо' : SOURCE_LABELS[source];
export const PRIMARY_SPOT_SYMBOLS: readonly SymbolName[] = ['BTCUSDT','ETHUSDT','SOLUSDT'];
export const isSpotSource = (source: unknown): source is SpotSource => SPOT_SOURCES.some(value => value === source);
export const isSpotSymbol = (symbol: unknown): symbol is SymbolName => typeof symbol === 'string' && /^[A-Z0-9]{1,48}USDT$/.test(symbol);
export function isSpotMarket(value: unknown): value is SpotMarket {
  if (!value || typeof value !== 'object') return false;
  const {instrument,name,tickSize,quantityStep} = value as Partial<SpotMarket>;
  if (typeof instrument !== 'string') return false;
  const [source,symbol] = instrument.split(':');
  return isSpotSource(source) && isSpotSymbol(symbol) && instrument === `${source}:${symbol}`
    && typeof name === 'string' && name.length > 0 && name.length <= 80
    && typeof tickSize === 'number' && Number.isFinite(tickSize) && tickSize > 0
    && typeof quantityStep === 'number' && Number.isFinite(quantityStep) && quantityStep > 0;
}
const spotMarkets = new Map<Instrument,SpotMarket>();
export function registerSpotMarkets(items: readonly SpotMarket[]): void {
  for (const item of items) if (isSpotMarket(item)) spotMarkets.set(item.instrument,item);
}
export const spotMarketInfo = (instrument: Instrument) => spotMarkets.get(instrument);

export const MINUTE = 60_000;
// Month durations are estimates for spacing only. Calendar boundaries use shiftBucket.
const minutesPerUnit: Record<string,number> = {m:1,h:60,d:1440,w:10080,M:43200};
export const DURATIONS = Object.fromEntries(SUPPORTED_INTERVALS.map(k =>
  [k, parseInt(k) * minutesPerUnit[k.slice(-1)] * MINUTE])) as Record<Interval,number>;
export function shiftBucket(start:number, interval:Interval, count = 1):number {
  const step = DURATIONS[interval], day = DURATIONS['1d'];
  if (step < day && day%step !== 0) {
    // Intraday candles restart at UTC midnight. The last bar may be shorter.
    const midnight = Math.floor(start/day)*day;
    const perDay = Math.ceil(day/step);
    const index = Math.floor((start-midnight)/step)+count;
    const days = Math.floor(index/perDay);
    return midnight+days*day+(index-days*perDay)*step;
  }
  if (!interval.endsWith('M')) return start + count * step;
  const d = new Date(start);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + count * parseInt(interval), 1);
}
export function fitsInside(base:Interval, target:Interval):boolean {
  if (target.endsWith('M')) return base.endsWith('M') ? parseInt(target)%parseInt(base)===0
    : DURATIONS['1d'] % DURATIONS[base] === 0;
  if (base.endsWith('M') || DURATIONS[base] >= DURATIONS[target]) return base===target;
  if (base.endsWith('w') && !target.endsWith('w')) return false;
  if (target.endsWith('w') && base.endsWith('d') && base!=='1d') return false;
  if (DURATIONS[base] < DURATIONS['1d'] && DURATIONS[target]>=DURATIONS['1d']) return DURATIONS['1d']%DURATIONS[base]===0;
  return DURATIONS[target] % DURATIONS[base] === 0;
}
export function sourceInterval(target:Interval, spot?:SpotSource):Interval {
  if (target.endsWith('M')) return '1M';
  if (target.endsWith('w')) return '1w';
  if (target.endsWith('d')) return '1d';
  const options:Interval[] = ['12h','8h','6h','4h','2h','1h','30m','15m','5m','3m','1m'];
  return options.find(k => !(spot==='okx-spot' && k==='8h') && fitsInside(k,target))!;
}

export const DETAILS: Record<SymbolName, { name: string; market: 'Perpetual'; base: number; start: number }> = {
  BTCUSDT: { name: 'Bitcoin', market: 'Perpetual', base: 95000, start: Date.UTC(2019, 8, 8, 17, 55) },
  ETHUSDT: { name: 'Ethereum', market: 'Perpetual', base: 3200, start: Date.UTC(2019, 10, 27, 7, 45) },
  SOLUSDT: { name: 'Solana', market: 'Perpetual', base: 155, start: Date.UTC(2020, 8, 14, 7) },
  SPYUSDT: { name: 'S&P 500 ETF', market: 'Perpetual', base: 680, start: Date.UTC(2026, 3, 6, 13, 40) },
  CLUSDT: { name: 'WTI Crude Oil', market: 'Perpetual', base: 76, start: Date.UTC(2026, 3, 1, 9) }
};

export function isContractInfo(value: unknown): value is ContractInfo {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<ContractInfo>;
  return typeof row.symbol === 'string' && /^[\p{L}\p{N}]{1,48}USDT$/u.test(row.symbol)
    && typeof row.name === 'string' && row.name.length > 0 && row.name.length <= 80
    && typeof row.start === 'number' && Number.isSafeInteger(row.start) && row.start > 0 && row.start <= 8.64e15
    && typeof row.tickSize === 'number' && Number.isFinite(row.tickSize) && row.tickSize > 0
    && typeof row.quantityStep === 'number' && Number.isFinite(row.quantityStep) && row.quantityStep > 0;
}

const contracts = new Map<SymbolName, ContractInfo>();
export function registerContracts(items: readonly ContractInfo[]): void {
  for (const item of items) {
    if (!isContractInfo(item)) continue;
    contracts.set(item.symbol, item);
    if (!SYMBOLS.includes(item.symbol)) {
      DETAILS[item.symbol] = { name: item.name, start: item.start, market: 'Perpetual', base: Math.max(1, item.tickSize * 1000) };
    }
  }
}
export function isKnownSymbol(value: unknown): value is SymbolName {
  return typeof value === 'string' && Object.hasOwn(DETAILS, value);
}
export function contractInfo(symbol: SymbolName): ContractInfo | undefined { return contracts.get(symbol); }

export const TOOLS = [
  'fibRetracement', 'fibExtension', 'horizontalRay', 'level', 'parallelChannel', 'zone',
  'verticalLine', 'crossLine', 'fibChannel', 'path', 'marker', 'arrow', 'trend', 'longPosition', 'shortPosition', 'note',
  ...addedDrawingIds
] as const;
export type DrawingKind = typeof TOOLS[number];
export type PositionKind = Extract<DrawingKind, 'longPosition' | 'shortPosition'>;
export const DRAWING_ANCHORS = {
  fibRetracement: 2, fibExtension: 3, horizontalRay: 1, level: 1, parallelChannel: 3,
  zone: 2, verticalLine: 1, crossLine: 1, fibChannel: 3, path: 24, marker: 4096, arrow: 2, trend: 2,
  longPosition: 4, shortPosition: 4, note: 1,
  ...Object.fromEntries(addedDrawingIds.map(kind => [kind, addedDrawings[kind][0]]))
} as Record<DrawingKind, number>;
export const isFreehand = (kind: DrawingKind | 'pointer'): kind is 'marker' | 'brush' | 'highlighter' =>
  kind === 'marker' || kind === 'brush' || kind === 'highlighter';
export const isMultiPointDrawing = (kind: DrawingKind | 'pointer') => kind === 'path' || kind === 'polyline';
export const minimumDrawingAnchors = (kind: DrawingKind): number =>
  isMultiPointDrawing(kind) || isFreehand(kind) ? 2 : DRAWING_ANCHORS[kind];
export type Anchor = { timestamp: number; value: number };
export type PositionSettings = {
  accountBalance: number;
  riskMode: 'percent' | 'fixed';
  riskPercent: number;
  riskAmount: number;
  sizingMode: 'risk' | 'manual';
  manualQuantity: number;
  feePercent: number;
};
export type DrawingStyle = {
  stroke: string;
  fill: string;
  textColor: string;
  width: number;
  dash: 'solid' | 'dashed' | 'dotted';
  fillOpacity: number;
  fontSize?: number;
  labels?: boolean;
  riskColor?: string;
  rewardColor?: string;
  intervals?: Interval[];
  extent?: 'none' | 'left' | 'right' | 'both';
  fib?: FibSettings;
  zone?: ZoneSettings;
  note?: NoteSettings;
};
export type NoteSettings = { background: boolean; border: boolean; wrap: boolean; bold: boolean; italic: boolean };
export type ZoneSettings = {
  background: boolean; middle: boolean; middleColor: string; middleWidth: number;
  middleDash: DrawingStyle['dash']; bold: boolean; italic: boolean;
  align: 'left' | 'center' | 'right'; placement: 'inside' | 'above' | 'below';
};
export type FibLevel = { ratio: number; enabled: boolean; color?: string };
export type FibSettings = {
  levels: FibLevel[];
  guide: boolean;
  guideColor: string;
  guideWidth: number;
  guideDash: DrawingStyle['dash'];
  reverse: boolean;
  percent: boolean;
};
export const DEFAULT_DRAWING_STYLE: Readonly<DrawingStyle> = {
  stroke: '#e5b37d', fill: '#d7a16a', textColor: '#f9d9b4', width: 1, dash: 'solid', fillOpacity: 14
};
export type Drawing = {
  screen?: {x:number; y:number};
  id: string;
  kind: DrawingKind;
  anchors: Anchor[];
  text: string;
  name?: string;
  style?: DrawingStyle;
  locked?: boolean;
  crossingAlert?: boolean;
  layer?: number;
  hidden?: boolean;
  position?: PositionSettings;
  attachment?: string;
};
/** One atomic change to the drawings of a single instrument. IDs must be unique across both lists. */
export type DrawingBatch = { upserts: Drawing[]; removals: string[] };
export type Bar = { timestamp: number; open: number; high: number; low: number; close: number; volume: number };
export type Series = { instrument: Instrument; interval: Interval };
export type LiveCandleEvent =
  | { id: number; state: 'connecting' | 'reconnecting' | 'online'; error?: string }
  | { id: number; history: Bar[]; current: Bar };
export type PageRequest = Series & { before?: number };
export type Page = { bars: Bar[]; more: boolean; earliest?: number; error?: string };
export type Backfill = { before: number; done: boolean };
export type Quote = { symbol: SymbolName; timestamp: number; price: number; change: number; percent: number };

export function dailySessionStart(timestamp = Date.now()): number {
  return Math.floor(timestamp / DURATIONS['1d']) * DURATIONS['1d'];
}

const mondayEpoch = Date.UTC(1970, 0, 5);
export function bucketStart(timestamp: number, interval: Interval): number {
  const duration = DURATIONS[interval];
  if (interval.endsWith('M')) {
    const d = new Date(timestamp);
    const span = parseInt(interval);
    const months=(d.getUTCFullYear()-1970)*12 + d.getUTCMonth();
    return Date.UTC(1970,Math.floor(months/span)*span,1);
  }
  const origin = interval.endsWith('w') ? mondayEpoch : duration<DURATIONS['1d'] ? dailySessionStart(timestamp) : 0;
  return origin + Math.floor((timestamp - origin) / duration) * duration;
}

export function dailyCandleQuote(symbol: SymbolName, candle?: Pick<Bar, 'timestamp' | 'open' | 'close'>): Quote | undefined {
  if (!candle || candle.timestamp !== dailySessionStart() || !Number.isFinite(candle.open) || candle.open <= 0 ||
      !Number.isFinite(candle.close) || candle.close <= 0) return;
  const change = candle.close - candle.open;
  const percent = change / candle.open * 100;
  if (Number.isFinite(percent)) return { symbol, timestamp: candle.timestamp, price: candle.close, change, percent };
}

export interface MarketDataApi {
  readonly streamsSpot?: boolean;
  cancelLoads(slot:number): Promise<void>;
  bars(request: PageRequest, slot?:number): Promise<Page>;
  refresh(request: Series, slot?:number): Promise<Bar[]>;
  startLive(id: number, request: Series, last?: number, slot?: number): Promise<void>;
  stopLive(id: number): Promise<void>;
  onLive(listener: (event: LiveCandleEvent) => void): () => void;
  catalog(): Promise<ContractInfo[]>;
  spotCatalog(source: SpotSource): Promise<SpotMarket[]>;
  quotes(symbols?: SymbolName[], source?: Source): Promise<Quote[]>;
  backfill(request: Series): Promise<Backfill>;
}

export interface CsvApi {
  importCsv(request: Series): Promise<{ count: number; intervals: Interval[] } | null>;
}

export interface DrawingStoreApi {
  drawings(instrument: Instrument): Promise<Drawing[]>;
  drawingInstruments?(): Promise<Instrument[]>;
  saveDrawing(instrument: Instrument, drawing: Drawing): Promise<void>;
  removeDrawing(instrument: Instrument, id: string): Promise<void>;
  applyDrawings(instrument: Instrument, batch: DrawingBatch): Promise<void>;
}

export interface MarketApi extends MarketDataApi, CsvApi, DrawingStoreApi {}

export type DrawingCloseApi = { protectWrite(): () => void } | DesktopDrawingCloseApi;

export interface DesktopDrawingCloseApi {
  watch(onClose: () => void): Promise<void>;
  respond(allowClose: boolean): Promise<void>;
}

// Stored drawings can outlive a listing or arrive before the first catalog response.
export function isDrawingInstrument(instrument:unknown):instrument is Instrument {
  if(typeof instrument!=='string')return false;
  const [venue,symbol]=instrument.split(':');
  return (SOURCES as readonly string[]).includes(venue) && instrument===venue+':'+symbol &&
    (isSpotSource(venue)?isSpotSymbol(symbol):/^[\p{L}\p{N}]{1,48}USDT$/u.test(symbol??''));
}

export function instrumentParts(instrument: Instrument): [Source, SymbolName] {
  if (typeof instrument !== 'string') throw new Error('Unknown instrument.');
  const [source, symbol] = instrument.split(':');
  if (!(SOURCES as readonly string[]).includes(source) || !(isSpotSource(source) ? isSpotSymbol(symbol) : isKnownSymbol(symbol))
      || instrument !== `${source}:${symbol}`) throw new Error('Unknown instrument.');
  return [source as Source, symbol as SymbolName];
}

const formerSpotSymbols = new Set<SymbolName>(['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

export function candleCacheKey(instrument: Instrument): CandleKey {
  const [source, symbol] = instrumentParts(instrument);
  // Legacy spot candles and cursors keep their existing keys. Drawing identities are independent of this cache.
  return source === 'binance' && formerSpotSymbols.has(symbol) ? `binance-futures:${symbol}` : instrument;
}
