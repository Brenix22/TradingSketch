import { fetchDailyQuotes, readCandles, type CandleQuery } from './binance.ts';
import { SOURCE_LABELS, isSpotMarket, type Interval, type SpotMarket, type SpotSource, type SymbolName } from './model.ts';

const hosts: Record<SpotSource,string> = {
  'binance-spot':'https://data-api.binance.vision',
  'bybit-spot':'https://api.bybit.com',
  'okx-spot':'https://www.okx.com'
};
import { composeBars } from './candles.ts';
import { sourceInterval, DURATIONS, type Bar } from './model.ts';

export function exchangePeriod(source:SpotSource, interval:Interval):string {
  if (source==='bybit-spot') return ({'1d':'D','1w':'W','1M':'M'} as Record<string,string>)[interval] ?? String(DURATIONS[interval]/60000);
  if (interval.endsWith('m')) return interval;
  return interval.toUpperCase() + (DURATIONS[interval]>=DURATIONS['6h']?'utc':'');
}
const retryAt = new Map<SpotSource,number>();
export const spotPageSize = (source: SpotSource) => source === 'okx-spot' ? 100 : 300;

async function publicData(source: SpotSource, path: string, params: URLSearchParams, request: typeof fetch): Promise<unknown> {
  const feed = SOURCE_LABELS[source];
  if ((retryAt.get(source) ?? 0) > Date.now()) throw new Error(`${feed}: превышен лимит запросов.`);
  const url = new URL(path,hosts[source]);
  url.search = params.toString();
  let response: Response;
  try { response = await request(url,{signal:AbortSignal.timeout(8000),redirect:'error'}); }
  catch { throw new Error(`${feed}: соединение недоступно.`); }
  if (response.status === 429 || response.status === 418) {
    const seconds = Number(response.headers.get('Retry-After'));
    retryAt.set(source,Date.now()+(seconds > 0 ? seconds : 30)*1000);
  }
  if (!response.ok) throw new Error(`${feed}: HTTP ${response.status}.`);
  return response.json();
}

type JsonRecord = Record<string,unknown>;
function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}

export async function spotBars(source: SpotSource, symbol: SymbolName, interval: Interval, query: CandleQuery, request = fetch):Promise<Bar[]> {
  const base = sourceInterval(interval,source);
  if (base !== interval) return composeBars(base,interval,query,spotPageSize(source),page=>spotBars(source,symbol,base,page,request));
  const params = new URLSearchParams({limit:String(Math.min(spotPageSize(source),query.limit))});
  let rows: unknown;
  if (source === 'binance-spot') {
    params.set('symbol',symbol);
    params.set('interval',interval);
    if (query.start !== undefined) params.set('startTime',String(query.start));
    if (query.before !== undefined) params.set('endTime',String(query.before-1));
    rows = await publicData(source,'/api/v3/klines',params,request);
  } else if (source === 'bybit-spot') {
    params.set('category','spot');
    params.set('symbol',symbol);
    params.set('interval',exchangePeriod(source,interval));
    if (query.start !== undefined) params.set('start',String(query.start));
    if (query.before !== undefined) params.set('end',String(query.before-1));
    const data = record(await publicData(source,'/v5/market/kline',params,request));
    const result = record(data.result);
    if (data.retCode === 0 && result.symbol === symbol && result.category === 'spot') rows = result.list;
  } else {
    params.set('instId',symbol.slice(0,-4)+'-USDT');
    params.set('bar',exchangePeriod(source,interval));
    if (query.start !== undefined) params.set('before',String(query.start-1));
    if (query.before !== undefined) params.set('after',String(query.before));
    const path = query.before === undefined ? '/api/v5/market/candles' : '/api/v5/market/history-candles';
    const data = record(await publicData(source,path,params,request));
    if (data.code === '0') rows = data.data;
  }
  return readCandles(rows,interval,query,SOURCE_LABELS[source]);
}

export const spotQuotes = (source: SpotSource, symbols: readonly SymbolName[], request = fetch) =>
  fetchDailyQuotes(symbols,(symbol,day) => spotBars(source,symbol,'1d',{limit:1,start:day},request),SOURCE_LABELS[source]);

export async function spotCatalog(source: SpotSource, request = fetch): Promise<SpotMarket[]> {
  let rows: unknown;
  if (source === 'binance-spot') {
    const data = await publicData(source,'/api/v3/exchangeInfo',new URLSearchParams({permissions:'SPOT',symbolStatus:'TRADING',showPermissionSets:'false'}),request);
    rows = record(data).symbols;
  } else if (source === 'bybit-spot') {
    const data = record(await publicData(source,'/v5/market/instruments-info',new URLSearchParams({category:'spot'}),request));
    if (data.retCode === 0) rows = record(data.result).list;
  } else {
    const data = record(await publicData(source,'/api/v5/public/instruments',new URLSearchParams({instType:'SPOT'}),request));
    if (data.code === '0') rows = data.data;
  }
  const markets = new Map<string,SpotMarket>();
  for (const row of Array.isArray(rows) ? rows : []) {
    const item = record(row);
    let name: unknown, tick: unknown, step: unknown, symbol: unknown;
    if (source === 'binance-spot' && item.status === 'TRADING' && item.quoteAsset === 'USDT' && item.isSpotTradingAllowed === true) {
      const filters = Array.isArray(item.filters) ? item.filters.map(record) : [];
      ({symbol} = item); name = item.baseAsset;
      tick = filters.find(filter => filter.filterType === 'PRICE_FILTER')?.tickSize;
      step = filters.find(filter => filter.filterType === 'LOT_SIZE')?.stepSize;
    } else if (source === 'bybit-spot' && item.status === 'Trading' && item.quoteCoin === 'USDT') {
      ({symbol} = item); name = item.baseCoin;
      tick = record(item.priceFilter).tickSize; step = record(item.lotSizeFilter).basePrecision;
    } else if (source === 'okx-spot' && item.state === 'live' && item.quoteCcy === 'USDT' &&
        typeof item.baseCcy === 'string' && item.instId === item.baseCcy+'-USDT') {
      name = item.baseCcy; symbol = item.baseCcy+'USDT'; tick = item.tickSz; step = item.lotSz;
    }
    const market = {instrument:`${source}:${symbol}`,name,tickSize:Number(tick),quantityStep:Number(step)};
    if (isSpotMarket(market)) markets.set(market.instrument,market);
  }
  if (!markets.size) throw new Error(`${SOURCE_LABELS[source]}: список пар USDT недоступен.`);
  return [...markets.values()];
}
