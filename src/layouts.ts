import { translate as uiText } from './i18n.ts';
// The same geometry drives both the miniature icons and the chart surfaces.
// "c" partitions columns into rows, "r" partitions rows into columns.
export const layouts = [
  'c1', 'c11','r11',
  'r111','c111','c12','r21','r12','c21',
  'c22','c1111','r1111','c13','r13','r121',
  'r14','c14','r23','c11111',
  'r33','c33','c111111',
  'c1111111',
  'r44','c44','c11111111',
  'r55','r66','c66','r77','r88','c4444'
] as const;
export type Layout = typeof layouts[number];
export const syncLabels = {
  instrument:uiText('Инструмент'), interval:uiText('Интервал'), crosshair:uiText('Перекрестие'),
  time:uiText('Время'), range:uiText('Диапазон дат')
};
export type SyncKey = keyof typeof syncLabels;
export type Links = Record<SyncKey,boolean>;
export const defaultLinks: Links = { instrument:false, interval:false, crosshair:true, time:false, range:false };
export type Arrangement<T> = { mode: Layout; selected: number; panels: T[]; links: Links; ratio: number };
export function cells(mode: Layout, ratio = .5) {
  const pattern = mode.slice(1);
  const groups = pattern.split('').map(Number);
  const result = groups.flatMap((size,i) => Array.from({length:size}, (_,j) => {
    const adjustable = mode==='c11' || mode==='r11';
    const x = adjustable ? (i ? ratio : 0) : i / groups.length;
    const w = adjustable ? (i ? 1-ratio : ratio) : 1 / groups.length;
    const y = j / size, h = 1 / size;
    return mode[0] === 'c' ? { x,y,w,h } : { x:y, y:x, w:h, h:w };
  }));
  return result;
}

export function readArrangement<T>(raw: unknown, parse: (value:unknown)=>T|undefined): Arrangement<T> | undefined {
  if (!raw || typeof raw!=='object') return;
  const { mode, selected, panels, links, ratio } = raw as Arrangement<T>;
  if (!layouts.includes(mode) || !Array.isArray(panels) || panels.length > 16 || panels.length < cells(mode).length) return;
  const safe: T[] = [];
  for (const value of panels) {
    const item = parse(value);
    if (!item) return;
    safe.push(item);
  }
  const settings = { ...defaultLinks };
  for (const key of Object.keys(settings) as SyncKey[]) {
    if (typeof links?.[key] === 'boolean') settings[key] = links[key];
  }
  return { mode, panels:safe, links:settings, ratio:Number.isFinite(ratio) ? Math.min(.82,Math.max(.18,ratio)) : .5,
    selected:Number.isInteger(selected) && selected>=0 && selected<cells(mode).length ? selected : 0 };
}
