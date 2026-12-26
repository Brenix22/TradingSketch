import { preferences } from './preferences.ts';
import { appLanguage, type AppLanguage } from './i18n.ts';
import { DURATIONS, INTERVALS, INTERVAL_LIMITS, isInterval, type Interval } from './model.ts';

export const DEFAULT_FAVORITES:Interval[] = ['1m','5m','15m','1h','4h','1d','1w','1M'];
export const DEFAULT_GRID:Interval[] = ['1m','2m','3m','5m','10m','15m','30m','45m','1h','2h','3h','4h','1d','1w','1M','3M','6M','12M'];
const units = {
  m:['м','минута','минуты','минут','minutes'],
  h:['ч','час','часа','часов','hours'],
  d:['Д','день','дня','дней','days'],
  w:['Н','неделя','недели','недель','weeks'],
  M:['М','месяц','месяца','месяцев','months']
};
const plural = new Intl.PluralRules('ru');
const unit = (k:Interval) => units[k.slice(-1) as keyof typeof units];
export function intervalLabel(k:Interval) { return appLanguage==='en' ? k : parseInt(k)+unit(k)[0]; }
export function intervalTitle(k:Interval, language:AppLanguage=appLanguage) {
  const count = parseInt(k);
  if (language==='en') return count+' '+(count===1 ? unit(k)[4].slice(0,-1) : unit(k)[4]);
  const form = plural.select(count);
  return count+' '+unit(k)[form==='one'?1:form==='few'?2:3];
}
export function customInterval(n:number, u:keyof typeof units):Interval|undefined {
  if (!Number.isInteger(n) || n<1 || n>INTERVAL_LIMITS[u]) return;
  if (u==='m' && n%60===0) return customInterval(n/60,'h');
  if (u==='h' && n===24) return '1d';
  const key=String(n)+u;
  return isInterval(key)?key:undefined;
}

export function sortedIntervals(values:Iterable<Interval>):Interval[] {
  return [...new Set(values)].sort((a,b)=>DURATIONS[a]-DURATIONS[b]);
}

// Include newly created intervals in related controls without rendering the
// entire universe of minute counts every time a dialog opens.
export function listedIntervals(current?:Interval):Interval[] {
  return sortedIntervals([...INTERVALS,...savedIntervals(preferences.getItem('interval-grid'),[]),
    ...(current ? [current] : [])]);
}

export function findIntervals(text:string):Interval[] {
  const query = text.trim().replace(/\s+/g,'');
  const mixed=/^(\d+)(?:ч|h|:)(\d{1,2})(?:м|m|мин)?$/i.exec(query);
  if (mixed && Number(mixed[2])<60) {
    const key=customInterval(Number(mixed[1])*60+Number(mixed[2]),'m');
    return key?[key]:[];
  }
  const match = /^(\d*)([a-zа-яё]*)$/i.exec(query);
  if (!match || !query) return [];
  const count=Number(match[1]||1);
  const suffix=match[2];
  const lower=suffix.toLowerCase();
  if (count<=0) return [];
  const results=new Set<Interval>();
  for (const u of Object.keys(units) as (keyof typeof units)[]) {
    if (suffix==='M'||suffix==='М') { if (u!=='M') continue; }
    else if (![u,...units[u]].some(s=>s.toLowerCase().startsWith(lower))) continue;
    const key=customInterval(count,u);
    if (key) results.add(key);
  }
  return [...results];
}
export function savedIntervals(raw:string|null, fallback:Interval[]):Interval[] {
  try {
    const values:unknown = JSON.parse(raw??'null');
    if (Array.isArray(values)) return sortedIntervals(values.filter(isInterval));
  } catch { /* Invalid preferences should not block chart startup. */ }
  return [...fallback];
}
