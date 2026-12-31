import { translate as uiText } from './i18n.ts';
import { bucketStart, isInterval, isSpotSymbol, SOURCES, type Instrument, type Interval } from './model.ts';

import {choices,conditions,hit,validateTarget,type Target} from './drawing-alert.ts';
export {conditions};
export const frequencies = { once:uiText('Один раз'), every:uiText('Каждый раз'), bar:uiText('Раз за свечу'), close:uiText('При закрытии свечи') };
export const states = { active:uiText('Активно'), paused:uiText('На паузе'), triggered:uiText('Сработало'), expired:uiText('Истекло') };
export type AlertInput = {
  instrument:Instrument; interval:Interval; target?:Target; price:number; condition:keyof typeof conditions;
  frequency:keyof typeof frequencies; name:string; message:string; desktop:boolean;
  sound:'bell'|'pulse'|'custom'|'off'; volume:number; expires:number|null;
};
export type PriceAlert = AlertInput & {
  id:string; created:number; armed:number; status:keyof typeof states; last?:number;
  entered?:boolean; detached?:'active'|'paused'|'triggered'; previous?:number; seen?:number; sequence?:string; firedBar?:number;
};
export type Tick = { price:number; time:number; sequence:string };
export type Trigger = { id:string; instrument:Instrument; name:string; price:number; actual:number;
  detail?:string; direction:'up'|'down'; time:number; message:string };
export type Snapshot = { alerts:PriceAlert[]; log:Trigger[]; feeds:Record<string,string>;
  custom:string; tray:boolean; native:boolean; warning:string; shown?:number };
export type Command = {op:'sync-rule';id:string;expected?:string;rule?:PriceAlert} | { op:'list'|'audio' } | {op:'import';name:string;bytes:Uint8Array} | { op:'save'; id?:string; input:AlertInput }
  | { op:'pause'|'resume'|'delete'; id:string } | { op:'tray'; value:boolean };
export type AlertEvent = { op:'sync' } | { op:'focus'; id:string; instrument:Instrument } |
  { op:'trigger'; event:Trigger; sound:AlertInput['sound']; volume:number };
export type AlertAPI = { run:(cmd:Command)=>Promise<Snapshot>; audio:()=>Promise<Uint8Array|null>;
  listen:(fn:(e:AlertEvent)=>void)=>void };

export function validateAlert(input:AlertInput, now:number):AlertInput {
  const {instrument,interval,price,condition,frequency,name,message,desktop,sound,volume,expires}=input;
  if(input.target!==undefined)validateTarget(input.target);
  if(!Object.hasOwn(choices(input.target?.kind),condition)||condition==='position'&&frequency!=='once')
    throw Error(uiText('Условие недоступно для этого объекта.'));
  const [source,symbol] = instrument.split(':');
  if (!SOURCES.some(s=>s===source) || !isSpotSymbol(symbol) || instrument!==source+':'+symbol ||
      !isInterval(interval) || !Object.hasOwn(conditions,condition) || typeof condition!=='string' ||
      !Object.hasOwn(frequencies,frequency) || typeof frequency!=='string' ||
      typeof name!=='string' || name.length>80 || typeof message!=='string' || message.length>400 ||
      typeof desktop!=='boolean' || !['off','pulse','bell','custom'].includes(sound) ||
      !Number.isInteger(volume) || volume<0 || volume>100) throw Error(uiText('Проверьте параметры оповещения.'));
  if (!Number.isFinite(price) || price<=0) throw Error(uiText('Цена должна быть больше нуля.'));
  if (expires!==null && (!Number.isSafeInteger(expires) || expires<=now || expires>8640000000000000))
    throw Error(uiText('Укажите будущую дату завершения.'));
  return {instrument,interval,...(input.target?{target:input.target}:{}),price:input.target?.anchors[0].value??price,condition,frequency,name:name.trim(),message:message.trim(),desktop,sound,volume,expires};
}

export function feedKey(a:AlertInput) {
  return a.instrument + (a.frequency==='close' ? ':'+a.interval : '');
}

// A touch counts on arrival. Departing the level does not count again.
export function evaluateAlert(a:PriceAlert,t:Tick):Trigger|undefined {
  if (a.status!=='active' || !Number.isFinite(t.price) || t.price<=0 || !Number.isSafeInteger(t.time)
    || t.time<a.armed || (a.expires!==null && t.time>=a.expires)
    || (a.seen!==undefined && (t.time<a.seen || (t.time===a.seen && t.sequence===a.sequence)))) return;
  const before=a.previous,previousTime=a.seen;
  a.seen=t.time;
  a.sequence=t.sequence;
  a.previous=t.price;
  const signal=hit(a,t,before,previousTime);
  if (!signal)return;
  const {direction,detail,level}=signal;
  const bar=bucketStart(t.time,a.interval);
  if ((a.frequency==='bar'||a.frequency==='close') && a.firedBar===bar) return;
  a.firedBar=bar;
  a.last=t.time;
  if (level==='entry') a.entered=true;
  else if (a.frequency==='once') a.status='triggered';
  return {id:a.id,instrument:a.instrument,name:a.name,price:signal.price,...(detail?{detail}:{}),actual:t.price,direction,time:t.time,message:a.message};
}

export function reviseAlert(input:AlertInput,now:number,old?:PriceAlert):PriceAlert {
  const clean=validateAlert(input,now);
  const same=old && JSON.stringify(old.target??null)===JSON.stringify(clean.target??null) && old.instrument===clean.instrument && old.price===clean.price &&
    old.frequency===clean.frequency && old.condition===clean.condition && old.interval===clean.interval;
  return {...(same?old:{}), ...clean,id:old?.id??crypto.randomUUID(),created:old?.created??now,
    armed:same?old.armed:now,status:old?.status==='paused'?'paused':same && old.status==='triggered'?'triggered':'active'};
}

export function rearm(a:PriceAlert,now:number):PriceAlert {
  if(a.detached)throw Error(uiText('Объект удалён. Сначала восстановите его.'));
  validateAlert(a,now);
  return {...a,armed:now,status:'active',entered:a.status==='paused'?a.entered:undefined,previous:undefined,seen:undefined,sequence:undefined,firedBar:undefined};
}
