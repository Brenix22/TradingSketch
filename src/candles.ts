import { DETAILS, isInterval, fitsInside, shiftBucket, sourceInterval, DURATIONS, INTERVALS, bucketStart, type Bar, type Interval, type SpotSource, type SymbolName } from './model.ts';
export { bucketStart } from './model.ts';

export function normalizeTimestamp(value: string | number): number {
  const numeric = Number(value);
  let parsed = NaN;
  if (Number.isFinite(numeric)) {
    parsed = numeric >= 1e14 ? numeric / 1000 : numeric < 1e11 ? numeric * 1000 : numeric;
  } else if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d\d:\d\d))?$/i.test(value)) {
    const calendarDate = value.slice(0, 10);
    const midnight = new Date(`${calendarDate}T00:00:00Z`);
    if (Number.isFinite(midnight.valueOf()) && midnight.toISOString().slice(0, 10) === calendarDate) {
      parsed = Date.parse(value);
    }
  }
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 8.64e15) throw new Error('Invalid timestamp');
  return parsed;
}

export function readBar(fields: readonly (string | number)[]): Bar {
  const [time, ...prices] = fields.slice(0, 6);
  if (prices.length !== 5 || [time, ...prices].some(value => typeof value !== 'number' &&
      (typeof value !== 'string' || !value.trim()))) throw new Error('Expected six OHLCV fields');
  const [open, high, low, close, volume] = prices.map(Number);
  if (![open, high, low, close, volume].every(Number.isFinite)
      || high < Math.max(open, close, low) || low > Math.min(open, close) || volume < 0) {
    throw new Error('Invalid OHLCV values');
  }
  return { timestamp: normalizeTimestamp(time), open, high, low, close, volume };
}

export function parseCsv(content: string): Bar[] {
  const bars = new Map<number, { bar: Bar; line: number }>();
  for (const [index, row] of content.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    if (!row.trim()) continue;
    const fields = row.split(',').map(value => value.trim().replace(/^"(.*)"$/, '$1'));
    if (bars.size === 0 && /^(timestamp|time|date|datetime|open[ _]?time)$/i.test(fields[0])) {
      const header = fields.slice(1, 6).map(field => field.toLowerCase().replace(/[^a-z]/g, ''));
      if (header.length !== 5 || !['open', 'high', 'low', 'close', 'volume'].every((field, i) =>
        header[i] === field || header[i] === `${field}price` || (field === 'volume' && header[i] === 'baseassetvolume'))) {
        throw new Error('The first six CSV columns must be timestamp, open, high, low, close, volume.');
      }
      continue;
    }
    const line = index + 1;
    let bar: Bar;
    try {
      bar = readBar(fields);
    } catch (error) {
      throw new Error(`CSV line ${line}: ${(error as Error).message}.`);
    }
    const previous = bars.get(bar.timestamp);
    if (!previous) {
      bars.set(bar.timestamp, { bar, line });
    } else {
      const existing = previous.bar;
      if (existing.open !== bar.open || existing.high !== bar.high || existing.low !== bar.low
          || existing.close !== bar.close || existing.volume !== bar.volume) {
        throw new Error(`CSV lines ${previous.line} and ${line} have conflicting OHLCV for ${new Date(bar.timestamp).toISOString()}.`);
      }
    }
  }
  if (bars.size === 0) throw new Error('The CSV contains no candles.');
  return Array.from(bars.values(), ({ bar }) => bar).sort((a, b) => a.timestamp - b.timestamp);
}

export function validateInterval(bars: readonly Bar[], interval: Interval): void {
  if (bars.some(bar => bucketStart(bar.timestamp, interval) !== bar.timestamp)) {
    throw new Error(`A timestamp falls outside the UTC ${interval} candle boundaries. Select the file’s timeframe and try again.`);
  }
  const duration = interval.endsWith('M') ? parseInt(interval) : DURATIONS[interval];
  if (duration < DURATIONS['1d'] && !interval.endsWith('M') && DURATIONS['1d']%duration!==0 &&
      bars.some((bar,i)=>i>0 && shiftBucket(bars[i-1].timestamp,interval)===bar.timestamp)) return;
  let cadence = 0;
  // Missing candles can leave only larger gaps. Their common divisor still identifies the base cadence.
  for (let index = 1; index < bars.length && cadence !== duration; index += 1) {
    let gap = bars[index].timestamp - bars[index - 1].timestamp;
    if (interval.endsWith('M')) {
      const current = new Date(bars[index].timestamp), prior = new Date(bars[index-1].timestamp);
      gap = (current.getUTCFullYear()-prior.getUTCFullYear())*12 + current.getUTCMonth()-prior.getUTCMonth();
    }
    while (gap > 0) {
      const remainder = cadence % gap;
      cadence = gap;
      gap = remainder;
    }
  }
  if (bars.length > 1 && cadence !== duration) {
    throw new Error(`The file may use a different timeframe from ${interval}. Select the file’s timeframe and try again.`);
  }
}

export function mergeCandles(derived: readonly Bar[], imported: readonly Bar[]): Bar[] {
  const result: Bar[] = [];
  let finer = 0;
  let direct = 0;
  while (finer < derived.length && direct < imported.length) {
    const summary = derived[finer];
    const authoritative = imported[direct];
    if (summary.timestamp < authoritative.timestamp) {
      result.push(summary);
      finer += 1;
    } else {
      result.push(authoritative);
      direct += 1;
      if (summary.timestamp === authoritative.timestamp) finer += 1;
    }
  }
  return result.concat(derived.slice(finer), imported.slice(direct));
}

export function aggregate(bars: readonly Bar[], interval: Interval): Bar[] {
  const result: Bar[] = [];
  for (const bar of bars) {
    const timestamp = bucketStart(bar.timestamp, interval);
    const current = result.at(-1);
    if (current?.timestamp === timestamp) {
      current.high = Math.max(current.high, bar.high);
      current.low = Math.min(current.low, bar.low);
      current.close = bar.close;
      current.volume += bar.volume;
    } else {
      result.push({ ...bar, timestamp });
    }
  }
  return result;
}

export function coarserIntervals(interval: Interval): Interval[] {
  return INTERVALS.filter(candidate => candidate !== interval && fitsInside(interval,candidate));
}

// Fetch an extra bucket so a partial first group on a page never becomes a candle.
export function composedLimit(size:number, target:Interval, spot?:SpotSource):number {
  const ratio = DURATIONS[target]/DURATIONS[sourceInterval(target,spot)];
  return ratio===1 ? size : Math.max(1,Math.floor(size/ratio)-1);
}

export async function composeBars(base:Interval, target:Interval, query:{start?:number;before?:number;limit:number},
  pageSize:number, fetchBase:(query:{start?:number;before?:number;limit:number})=>Promise<Bar[]>):Promise<Bar[]> {
  const ratio = DURATIONS[target]/DURATIONS[base];
  const rows:Bar[]=[];
  // An odd interval such as 127m can span several exchange pages. Walk
  // backward to its actual open (not just N minutes before the latest trade).
  const limit=Math.min(pageSize,(query.limit+1)*ratio);
  if (ratio*2<=pageSize) {
    rows.push(...await fetchBase({...query,limit}));
  } else {
    const latest=shiftBucket(bucketStart(Date.now(),base),base);
    const before=Math.min(query.before??latest,latest);
    // Chart pages ask for one large bucket, while alert checks and refreshes
    // need the previous bucket as well. Bound catch-up requests after outages.
    const count=Math.min(3,query.limit);
    const start=query.start??shiftBucket(bucketStart(before-1,target),target,1-count);
    const end=query.start===undefined ? before : Math.min(before,shiftBucket(start,target,count));
    for (let cursor=end;cursor>start;) {
      const lower=Math.max(start,shiftBucket(cursor,base,-pageSize));
      const chunk=await fetchBase({start:lower,before:cursor,limit:pageSize});
      if (!chunk.length) break;
      rows.unshift(...chunk);
      cursor=lower;
    }
  }
  const candles = aggregate(rows,target);
  const first = rows[0], last = rows.at(-1);
  if (!first || !last) return [];
  const times = new Set(rows.map(b=>b.timestamp));
  const result = candles.filter(bar=>{
    if (bar.timestamp < first.timestamp) return false;
    const end = shiftBucket(bar.timestamp,target);
    // Only the still-open candle may have a shorter tail.
    const until = Math.min(end,shiftBucket(bucketStart(Date.now(),base),base));
    for (let t=bar.timestamp;t<until;t=shiftBucket(t,base)) if (!times.has(t)) return false;
    return true;
  });
  return query.start === undefined ? result.slice(-query.limit) : result.slice(0,query.limit);
}

export function demoCandles(symbol: SymbolName, interval: Interval): Bar[] {
  const start = Date.UTC(2025, 0, 1);
  const count = 365 * 24 * 12;
  const { base } = DETAILS[symbol];
  let randomSeed = Math.floor(base * 100) || 1;
  const random = () => {
    randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0;
    return randomSeed / 2 ** 32;
  };
  const bars: Bar[] = [];
  let open = base * 0.88;
  for (let index = 0; index < count; index += 1) {
    const target = base * (0.94 + 0.17 * index / count + 0.065 * Math.sin(index / 3800));
    const trend = (target / open - 1) * 0.0005 + 0.00018 * Math.sin(index / 103);
    const close = open * (1 + trend + (random() - 0.5) * 0.0036);
    const high = Math.max(open, close) * (1 + random() * 0.0013);
    const low = Math.min(open, close) * (1 - random() * 0.0013);
    const volume = Math.round(30 + 180 * random() ** 3 + Math.abs(close - open) / open * 24000);
    const timestamp = start + index * DURATIONS['5m'];
    if (DURATIONS[interval] % DURATIONS['5m'] === 0) bars.push({ timestamp, open, high, low, close, volume });
    else {
      // Split the deterministic fixture without changing its existing five-minute OHLCV.
      const path = [open,(open+low)/2,low,high,(high+close)/2,close];
      for (let i=0;i<5;i++) bars.push({timestamp:timestamp+i*60000,open:path[i],close:path[i+1],
        low:Math.min(path[i],path[i+1]), high:Math.max(path[i],path[i+1]),
        volume:Math.floor(volume*(i+1)/5)-Math.floor(volume*i/5)});
    }
    open = close;
  }
  return interval === '5m' ? bars : aggregate(bars, interval);
}
