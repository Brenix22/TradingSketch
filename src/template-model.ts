import { preferences } from './preferences.ts';
import { isFreehand, DEFAULT_DRAWING_STYLE, type Drawing, type DrawingKind, type DrawingStyle } from './model.ts';
import { initialExtent, initialFib, isFib, freehandStyle, noteSettings, noteStyle, supportsExtent, validDrawingSettings, zoneStyle, zoneSettings } from './drawing-settings.ts';
import { DEFAULT_POSITION_SETTINGS, DEFAULT_POSITION_STYLE, isPositionKind } from './position.ts';

export type Preset = Pick<Drawing, 'style' | 'position'> & { text?: string };
type Template = { name: string; kind: DrawingKind; values: Preset };
const libraryKey = 'drawing-templates-v1';
const defaultKey = (kind: DrawingKind) => 'drawing-default:' + kind;

function newFib(kind:DrawingKind){
  const fib=initialFib(kind);
  if(kind!=='fibRetracement' && kind!=='fibExtension')return {...fib,guideColor:'#2962ff'};
  const colors:Record<number,string>={0:'#787b86',0.236:'#f23645',0.382:'#ff9800',0.5:'#4caf50',0.618:'#089981',0.786:'#00bcd4',1:'#787b86',1.618:'#2962ff',2.618:'#f23645',3.618:'#9c27b0',4.236:'#e91e63'};
  return {...fib,guide:true,guideColor:'#787b86',levels:fib.levels.map(l=>({...l,enabled:!!colors[l.ratio],color:colors[l.ratio]}))};
}

export function drawingDefaults(kind: DrawingKind): Preset {
  // Only new objects get these colors. Existing drawings retain their serialized styles.
  const standard = { ...DEFAULT_DRAWING_STYLE, stroke:'#2962ff', fill:'#2962ff', textColor:'#131722' };
  if(kind==='arrowMarker')standard.fillOpacity=100;
  if(kind==='parallelChannel')standard.fillOpacity=20;
  if(kind==='headShoulders')Object.assign(standard,{stroke:'#089981',fill:'#089981',fillOpacity:15});
  const base = isPositionKind(kind) ? { style: { ...DEFAULT_POSITION_STYLE, riskColor:'#f23645', rewardColor:'#089981' }, position: { ...DEFAULT_POSITION_SETTINGS } }
    : isFib(kind) ? { style: { ...standard, fib: newFib(kind) } }
    : kind === 'zone' ? { style: zoneStyle } : kind === 'note' ? { style: noteStyle }
    : isFreehand(kind) ? { style: freehandStyle(kind) } : { style: standard };
  try {
    const saved = JSON.parse(preferences.getItem(defaultKey(kind)) ?? 'null') as Preset | null;
    if (saved?.style && validDrawingSettings(saved.style)) return { ...base, ...saved, style: { ...DEFAULT_DRAWING_STYLE, ...base.style, ...saved.style } };
  } catch { /* A malformed preference falls back to the built-in style. */ }
  return base;
}

export function compatiblePreset(source: DrawingKind, target: DrawingKind, preset: Preset, current: Preset): Preset {
  const { fib, extent, riskColor, rewardColor, zone, note, ...shared } = preset.style ?? DEFAULT_DRAWING_STYLE;
  const style: DrawingStyle = { ...DEFAULT_DRAWING_STYLE, ...current.style,
    intervals: shared.intervals, labels: shared.labels ?? true, fontSize: shared.fontSize ?? 12, ...shared };
  if (isFib(source) && isFib(target)) style.fib = fib ?? initialFib(source, true);
  if (source === 'zone' && target === 'zone') style.zone = zone ?? { ...zoneSettings, middle: false };
  if (source === 'note' && target === 'note') style.note = note ?? noteSettings;
  if (supportsExtent(source) && supportsExtent(target)) style.extent = extent ?? initialExtent(source);
  if (isPositionKind(target) && isPositionKind(source)) {
    style.rewardColor = rewardColor ?? DEFAULT_POSITION_STYLE.rewardColor;
    style.riskColor = riskColor ?? DEFAULT_POSITION_STYLE.riskColor;
    return { style, position: preset.position ?? DEFAULT_POSITION_SETTINGS,
      ...(source === target && preset.text !== undefined ? { text: preset.text } : {}) };
  }
  return { style, ...(source === target && target !== 'note' && preset.text !== undefined ? { text: preset.text } : {}) };
}

export function saveDefault(kind: DrawingKind, preset: Preset) {
  preferences.setItem(defaultKey(kind), JSON.stringify(preset));
}

export function lastStyle(kind: DrawingKind): Preset {
  const base = drawingDefaults(kind);
  try {
    const saved = JSON.parse(preferences.getItem('drawing-last:' + kind) ?? 'null') as Preset | null;
    if (saved?.style && validDrawingSettings(saved.style)) return { ...base, ...saved };
  } catch { /* Use tool defaults when a saved preference is unreadable. */ }
  return base;
}

function library(): Template[] {
  try {
    const list: unknown = JSON.parse(preferences.getItem(libraryKey) ?? '[]');
    return Array.isArray(list) ? list.filter(item => typeof item?.name === 'string' && item.values?.style && validDrawingSettings(item.values.style)) : [];
  } catch { return []; }
}

export function drawingTemplates(kind: DrawingKind): Template[] {
  return library().filter(item => item.kind === kind);
}

export function saveDrawingTemplate(kind: DrawingKind, name: string, values: Preset): boolean {
  const current = library();
  const label = name.trim().slice(0, 64);
  if (!label || current.some(item => item.kind === kind && item.name.toLowerCase() === label.toLowerCase())) return false;
  preferences.setItem(libraryKey, JSON.stringify([...current, { name:label, kind, values }]));
  return true;
}

export function removeDrawingTemplate(kind: DrawingKind, name: string): boolean {
  const current = library();
  const remaining = current.filter(item => item.kind !== kind || item.name !== name);
  if (remaining.length === current.length) return false;
  preferences.setItem(libraryKey, JSON.stringify(remaining));
  return true;
}

export function drawingDefaultTemplate(kind: DrawingKind): Preset {
  const defaults = drawingDefaults(kind);
  return { ...defaults, style: { ...DEFAULT_DRAWING_STYLE, intervals:undefined, extent:initialExtent(kind),
    ...(isFib(kind) ? { fib:initialFib(kind) } : {}), ...defaults.style } };
}
