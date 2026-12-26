import { bucketStart, composeBars, readBar } from './candles.ts';
import { sourceInterval } from './model.ts';
import { SYMBOLS, dailyCandleQuote, dailySessionStart, isContractInfo, type Bar, type ContractInfo, type Interval, type Quote, type SymbolName } from './model.ts';

export type CandleQuery = { limit: number; before?: number; start?: number };
const futuresApi = 'https://fapi.binance.com/fapi/v1/';
let retryAt = 0;

async function fetchFutures(path: 'exchangeInfo' | 'klines', symbol: SymbolName | undefined, params: URLSearchParams, request: typeof fetch): Promise<unknown> {
  const url = new URL(path, futuresApi);
  if (symbol) params.set('symbol', symbol);
  url.search = params.toString();
  if (retryAt > Date.now()) throw new Error('Binance Futures rate limit reached. Try again later.');
  let response: Response;
  try {
    response = await request(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
  } catch {
    throw new Error('Binance Futures is unreachable. Cached candles are available where previously loaded.');
  }
  if (response.status === 429 || response.status === 418) {
    const seconds = Number(response.headers.get('Retry-After'));
    retryAt = Date.now() + (seconds > 0 ? seconds : 60) * 1000;
    throw new Error('Binance Futures rate limit reached. Try again later.');
  }
  if (!response.ok) throw new Error(symbol ? `Binance Futures returned HTTP ${response.status} for ${symbol}.`
    : `Binance Futures: HTTP ${response.status}. Повторите запрос позже.`);
  return response.json();
}

export async function binanceBars(symbol: SymbolName, interval: Interval, query: CandleQuery, request = fetch): Promise<Bar[]> {
  const base = sourceInterval(interval);
  if (base !== interval) return composeBars(base,interval,query,1000,page=>binanceBars(symbol,base,page,request));
  const params = new URLSearchParams({ interval, limit: String(Math.min(1000, query.limit)) });
  if (query.start !== undefined) params.set('startTime', String(query.start));
  if (query.before !== undefined) params.set('endTime', String(query.before - 1));
  const data = await fetchFutures('klines', symbol, params, request);
  return readCandles(data, interval, query, 'Binance Futures');
}

export function readCandles(data: unknown, interval: Interval, query: CandleQuery, feed: string): Bar[] {
  if (!Array.isArray(data) || data.some(row => !Array.isArray(row))) throw new Error(`${feed} returned unexpected candles.`);
  const rows = data.map(row => readBar(row)).sort((a, b) => a.timestamp - b.timestamp);
  const bars: Bar[] = [];
  for (const bar of rows) {
    if (bucketStart(bar.timestamp, interval) !== bar.timestamp
        || (query.before !== undefined && bar.timestamp >= query.before)
        || (query.start !== undefined && bar.timestamp < query.start)) {
      throw new Error(`${feed} returned a candle outside the requested UTC boundaries.`);
    }
    const previous = bars.at(-1);
    if (previous?.timestamp === bar.timestamp) {
      if (previous.open !== bar.open || previous.high !== bar.high || previous.low !== bar.low
          || previous.close !== bar.close || previous.volume !== bar.volume) {
        throw new Error(`${feed} returned conflicting candles for the same open time.`);
      }
    } else bars.push(bar);
  }
  return bars;
}

export async function binanceCatalog(request = fetch): Promise<ContractInfo[]> {
  const data = await fetchFutures('exchangeInfo', undefined, new URLSearchParams(), request);
  const contracts = new Map<SymbolName, ContractInfo>();
  if (data && typeof data === 'object' && 'symbols' in data && Array.isArray(data.symbols)) {
    for (const entry of data.symbols) {
      if (!entry || entry.contractType !== 'PERPETUAL' || entry.status !== 'TRADING' || entry.quoteAsset !== 'USDT'
          || !Array.isArray(entry.filters)) continue;
      const price = entry.filters.find((f: { filterType?: string }) => f?.filterType === 'PRICE_FILTER');
      const lot = entry.filters.find((f: { filterType?: string }) => f?.filterType === 'LOT_SIZE');
      const item = { symbol: entry.symbol, name: entry.baseAsset, start: entry.onboardDate,
        tickSize: Number(price?.tickSize), quantityStep: Number(lot?.stepSize) };
      if (isContractInfo(item)) contracts.set(item.symbol, item);
    }
  }
  if (!contracts.size) throw new Error('Биржа не вернула список бессрочных контрактов USDT.');
  return [...contracts.values()];
}

export async function binanceQuotes(request = fetch, selected: readonly SymbolName[] = SYMBOLS): Promise<Quote[]> {
  return fetchDailyQuotes(selected, (symbol,day) => binanceBars(symbol,'1d',{limit:1,start:day},request),'Binance Futures');
}

export async function fetchDailyQuotes(selected: readonly SymbolName[],
  load: (symbol: SymbolName, day: number) => Promise<Bar[]>, feed: string): Promise<Quote[]> {
  const symbols = [...new Set(selected)];
  if (!symbols.length) return [];
  const quotes: Quote[] = [];
  let firstError: unknown;
  const batchSize = 8;
  for (let offset = 0; offset < symbols.length; offset += batchSize) {
    const results = await Promise.allSettled(symbols.slice(offset, offset + batchSize).map(async symbol => {
      const bars = await load(symbol,dailySessionStart());
      const quote = dailyCandleQuote(symbol, bars.at(-1));
      if (!quote) throw new Error(`${feed} returned no valid current daily candle for ${symbol}.`);
      return quote;
    }));
    for (const result of results) {
      if (result.status === 'fulfilled') quotes.push(result.value);
      else firstError ??= result.reason;
    }
  }
  const day = dailySessionStart();
  const current = quotes.filter(quote => quote.timestamp === day);
  if (!current.length) throw firstError ?? new Error('Котировки текущей дневной свечи недоступны.');
  return current;
}
