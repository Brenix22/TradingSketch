import { DEFAULT_DRAWING_STYLE, INTERVALS, isInterval, type Interval, type DrawingKind, type DrawingStyle, type FibSettings, type NoteSettings, type ZoneSettings } from './model.ts';

// Older editors serialized every known interval when the user selected "all".
export function visibleOnInterval(list:Interval[]|undefined, interval:Interval):boolean {
  return !list || list.includes(interval) ||
    (list.length===INTERVALS.length && INTERVALS.every(k=>list.includes(k)));
}

const classicFib = (kind: DrawingKind) => kind === 'fibRetracement' || kind === 'fibExtension' || kind === 'fibChannel';
const advancedFibLevels: Partial<Record<DrawingKind,number[]>> = {
  fibTimeZone:[0,1,2,3,5,8,13,21,34,55,89,144],trendFibTime:[0,.382,.5,.618,1,1.382,1.618,2,2.618,3.618,4.236],
  fibFan:[.236,.382,.5,.618,.786,1],fibCircles:[.236,.382,.5,.618,.786,1,1.272,1.618,2.618],
  fibArcs:[.236,.382,.5,.618,.786,1,1.272,1.618,2.618],fibWedge:[.236,.382,.5,.618,.786,1]
};
export const isFib = (kind: DrawingKind) => classicFib(kind) || Object.hasOwn(advancedFibLevels,kind);
export const supportsExtent = (kind: DrawingKind) => classicFib(kind) || kind === 'trend' || kind === 'parallelChannel' || kind === 'zone';
export const zoneSettings: ZoneSettings = { background: true, middle: true, middleColor: '#ffeb3b', middleWidth: 2,
  middleDash: 'dashed', bold: false, italic: false, align: 'center', placement: 'inside' };
export const zoneStyle: DrawingStyle = { ...DEFAULT_DRAWING_STYLE, stroke: '#ffeb3b', fill: '#ffeb3b',
  fillOpacity: 20, width: 2, fontSize: 22, textColor: '#000000', zone: zoneSettings };
export const noteSettings: NoteSettings = { background: false, border: false, wrap: false, bold: false, italic: false };
export const noteStyle: DrawingStyle = { ...DEFAULT_DRAWING_STYLE, stroke: '#747474', fill: '#2962ff',
  fillOpacity: 20, fontSize: 12, textColor: '#161616', note: noteSettings };
export const markerStyle: DrawingStyle = { ...DEFAULT_DRAWING_STYLE, stroke: '#000000', width: 8 };
export function freehandStyle(kind: 'marker' | 'brush' | 'highlighter'): DrawingStyle {
  if (kind === 'marker') return markerStyle;
  return kind === 'brush' ? {...markerStyle,width:2} : {...markerStyle,stroke:'#e8b53366'};
}
export const initialExtent = (kind: DrawingKind) => kind === 'fibExtension' ? 'right' : 'none';

export function initialFib(kind: DrawingKind, legacy = false): FibSettings {
  const advanced = advancedFibLevels[kind];
  if (advanced) return { levels:advanced.map(ratio=>({ratio,enabled:true})),guide:false,
    guideColor:DEFAULT_DRAWING_STYLE.stroke,guideWidth:1,guideDash:'dashed',reverse:false,percent:false };
  const ratios = [0, .236, .382, .5, .618, .786, 1, 1.272, 1.414, 1.618, 2, 2.272, 2.414,
    2.618, 3, 3.272, 3.414, 3.618, 4, 4.236, 4.414, 4.618, -.272, -.618];
  const active = kind === 'fibExtension' ? [0, .382, .618, 1, 1.272, 1.618, 2.618]
    : kind === 'fibChannel' ? [0, .236, .382, .5, .618, .786, 1, 1.618] : [0, .236, .382, .5, .618, .786, 1];
  const retracement = [0, .3, .382, .5, .618, .786, 1, 1.618, 2.618, .812, 4.236, -1.728,
    1.414, 2.272, 2.414, 2, 3, 3.272, 3.414, 4, 4.272, 4.414, 4.618, 4.764];
  const levels = kind === 'fibRetracement' && !legacy
    ? retracement.map(ratio => ({ ratio, enabled: [0, .5, 1].includes(ratio),
      color: ratio === .618 ? '#a99843' : ratio === .786 ? '#5982bd' : undefined }))
    : ratios.map(ratio => ({ ratio, enabled: active.includes(ratio) }));
  return { levels, guide: kind === 'fibExtension',
    guideColor: DEFAULT_DRAWING_STYLE.stroke, guideWidth: 1, guideDash: 'dashed',
    reverse: legacy && kind === 'fibRetracement', percent: false };
}

export function validDrawingSettings(style: DrawingStyle): boolean {
  if (style.intervals !== undefined && (!Array.isArray(style.intervals) ||
      !style.intervals.every(v => isInterval(v)) || new Set(style.intervals).size !== style.intervals.length)) return false;
  if (style.extent !== undefined && !['none', 'left', 'right', 'both'].includes(style.extent)) return false;
  if (style.note !== undefined && (!style.note ||
      ![style.note.background,style.note.border,style.note.wrap,style.note.bold,style.note.italic].every(value => typeof value === 'boolean'))) return false;
  if (style.zone !== undefined) {
    const z = style.zone;
    if (!z || ![z.background,z.middle,z.bold,z.italic].every(v => typeof v === 'boolean') ||
      !/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(z.middleColor) || !Number.isInteger(z.middleWidth) || z.middleWidth < 1 || z.middleWidth > 8 ||
      !['solid','dashed','dotted'].includes(z.middleDash) || !['left','center','right'].includes(z.align) ||
      !['inside','above','below'].includes(z.placement)) return false;
  }
  const fib = style.fib;
  if (fib === undefined) return true;
  const color = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value);
  return !!fib && Array.isArray(fib.levels) && fib.levels.length >= 1 && fib.levels.length <= 24 &&
    fib.levels.every(level => level && Number.isFinite(level.ratio) && typeof level.enabled === 'boolean' &&
      (level.color === undefined || color(level.color))) && color(fib.guideColor) &&
    Number.isInteger(fib.guideWidth) && fib.guideWidth >= 1 && fib.guideWidth <= 8 &&
    ['solid', 'dashed', 'dotted'].includes(fib.guideDash) &&
    [fib.guide, fib.reverse, fib.percent].every(value => typeof value === 'boolean');
}
