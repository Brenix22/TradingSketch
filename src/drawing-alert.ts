import { translate as uiText } from './i18n.ts';
import type { Anchor, Drawing, DrawingKind } from './model.ts';
import { calculatePosition, DEFAULT_POSITION_SETTINGS, isPositionKind, type PositionSpec } from './position.ts';
import type { PriceAlert, Tick } from './alerts.ts';

export const lineConditions = {
  both:uiText('Пересечение'), up:uiText('Пересечение снизу вверх'), down:uiText('Пересечение сверху вниз'),
  above:uiText('Больше чем'), below:uiText('Меньше чем')
};
const zoneConditions = {
  enter:uiText('Входит в прямоугольник'), exit:uiText('Выходит из прямоугольника'),
  inside:uiText('В прямоугольнике'), outside:uiText('Вне прямоугольника'),
  above:uiText('Больше чем'),below:uiText('Меньше чем')
};
const channelConditions = {...zoneConditions,enter:uiText('Входит в канал'),exit:uiText('Выходит из канала'),inside:uiText('В канале'),outside:uiText('Вне канала')};
const positionConditions = {position:uiText('Достигает уровня входа, стоп-уровня или цели')};
export const conditions = {...lineConditions,...zoneConditions,...positionConditions};
export const drawingLabels = {
  level:uiText('Горизонтальная линия'), horizontalRay:uiText('Горизонтальный луч'), trend:uiText('Линия тренда'),
  zone:uiText('Прямоугольник'),parallelChannel:uiText('Параллельный канал'),
  longPosition:uiText('Длинная позиция'),shortPosition:uiText('Короткая позиция')
};
export type AlertKind=keyof typeof drawingLabels;
export function supportsAlert(kind:DrawingKind):kind is AlertKind {return Object.hasOwn(drawingLabels,kind);}
export type Target={
  id:string;kind:AlertKind;anchors:Anchor[];name?:string;spec?:PositionSpec;
  quantity?:number;profit?:number;risk?:number;
};
export function choices(kind?:AlertKind) {
  if(kind==='zone')return zoneConditions;
  if(kind==='parallelChannel')return channelConditions;
  if(kind&&isPositionKind(kind))return positionConditions;
  return lineConditions;
}
export function targetName(target:Target){
  return drawingLabels[target.kind]+(target.name?' · '+target.name:'');
}
export function conditionText(a:Pick<PriceAlert,'condition'|'target'>) {
  const list:Record<string,string>=choices(a.target?.kind);
  return list[a.condition]??conditions[a.condition];
}
export function drawingTarget(d:Drawing,spec?:PositionSpec):Target {
  if(!supportsAlert(d.kind))throw Error(uiText('Для этого объекта нет оповещений.'));
  const result:Target={id:d.id,kind:d.kind,anchors:d.anchors.map(({timestamp,value})=>({timestamp,value})),name:d.name};
  if(isPositionKind(d.kind)&&spec){
    const stats=calculatePosition(d.kind,d.anchors,d.position??DEFAULT_POSITION_SETTINGS,spec);
    result.spec=spec;result.quantity=stats.quantity;result.profit=stats.netProfit;result.risk=stats.monetaryRisk;
  }
  validateTarget(result);
  return result;
}
export function validateTarget(t:Target) {
  if(!t||!supportsAlert(t.kind)||typeof t.id!=='string'||!t.id||t.id.length>80||
    !Array.isArray(t.anchors)||t.anchors.length!==(isPositionKind(t.kind)?4:t.kind==='parallelChannel'?3:
      t.kind==='zone'||t.kind==='trend'?2:1)||t.anchors.some(p=>!Number.isSafeInteger(p.timestamp)||!Number.isFinite(p.value)||p.value<=0))
    throw Error(uiText('Некорректные точки объекта.'));
  const [a,b,c]=t.anchors;
  if((t.kind==='trend'||t.kind==='parallelChannel')&&a.timestamp===b.timestamp)
    throw Error(uiText('Для наклонной линии выберите разные моменты времени.'));
  if(isPositionKind(t.kind)&&!(t.kind==='longPosition'?b.value<a.value&&a.value<c.value:c.value<a.value&&a.value<b.value))
    throw Error(uiText('Проверьте цены входа, стопа и цели.'));
}

// Evaluate in market coordinates. A zoom, pan or switch to another chart cannot change the rule.
export function bounds(a:Pick<PriceAlert,'target'|'price'>,time:number):[number,number] {
  const t=a.target;
  if(!t)return [a.price,a.price];
  const [p,q,r]=t.anchors;
  if(t.kind==='zone')return [Math.min(p.value,q.value),Math.max(p.value,q.value)];
  if(t.kind==='trend'||t.kind==='parallelChannel'){
    const at=(x:number)=>p.value+(q.value-p.value)*(x-p.timestamp)/(q.timestamp-p.timestamp);
    const y=at(time), delta=r?r.value-at(r.timestamp):0;
    return [Math.min(y,y+delta),Math.max(y,y+delta)];
  }
  return [p.value,p.value];
}

const fmt=(n:number)=>n.toLocaleString('ru-RU',{maximumFractionDigits:8});
export function hit(a:PriceAlert,t:Tick,before:number|undefined,previousTime:number|undefined) {
  const [low,high]=bounds(a,t.time);
  const [oldLow,oldHigh]=bounds(a,previousTime??t.time);
  const price=t.price;
  const direction=price>=(before??price)?'up' as const:'down' as const;
  const crosses=(v:number)=>before!==undefined&&(before<v&&price>=v||before>v&&price<=v);
  if(a.condition==='position'&&a.target){
    const [entry,stop,target]=a.target.anchors.map(p=>p.value);
    const long=a.target.kind==='longPosition';
    const level=!a.entered?(crosses(entry)||before===undefined&&price===entry?'entry':undefined)
      :(long?price<=stop:price>=stop)?'stop':(long?price>=target:price<=target)?'target':undefined;
    if(!level)return;
    const mark=level==='entry'?entry:level==='target'?target:stop;
    const pnl=level==='entry'?0:level==='target'?a.target.profit:a.target.risk===undefined?undefined:-a.target.risk;
    const detail=[targetName(a.target),{entry:uiText('Вход'),stop:uiText('Стоп'),target:uiText('Цель')}[level]+' '+fmt(mark),
      a.target.quantity!==undefined?uiText('Кол-во ')+fmt(a.target.quantity):'',pnl!==undefined?uiText('ПР/УБ ')+fmt(pnl)+' USDT':''].filter(Boolean).join(' · ');
    return {price:mark,direction,detail,level};
  }
  const inside=price>=low&&price<=high;
  const wasInside=before!==undefined&&before>=oldLow&&before<=oldHigh;
  const up=before!==undefined&&before<oldLow&&price>=low;
  const down=before!==undefined&&before>oldHigh&&price<=high;
  let match=false;
  switch(a.condition){
    case 'both':match=up||down;break;
    case 'up':match=up;break;
    case 'down':match=down;break;
    case 'above':match=price>high;break;
    case 'below':match=price<low;break;
    case 'enter':match=up||down;break;
    case 'exit':match=wasInside&&!inside;break;
    case 'inside':match=inside;break;
    case 'outside':match=!inside;break;
  }
  if(!match)return;
  // A continuous true state is a single occurrence, not an alert per trade.
  if(a.frequency==='every'&&before!==undefined&&(
    (a.condition==='above'&&before>oldHigh)||(a.condition==='below'&&before<oldLow)||
    (a.condition==='inside'&&wasInside)||(a.condition==='outside'&&!wasInside)))return;
  const mark=a.condition==='enter'?(up?low:high):price>=high?high:low;
  return {price:mark,direction:up?'up' as const:down?'down' as const:direction,
    detail:a.target?targetName(a.target)+' · '+conditionText(a):undefined,level:undefined};
}
