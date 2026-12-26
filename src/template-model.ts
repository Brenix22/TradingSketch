import { preferences } from './preferences.ts';
import { DEFAULT_DRAWING_STYLE, type Drawing, type DrawingKind, type DrawingStyle } from './model.ts';
import { initialExtent, initialFib, isFib, markerStyle, noteSettings, noteStyle, supportsExtent, validDrawingSettings, zoneStyle, zoneSettings } from './drawing-settings.ts';
import { DEFAULT_POSITION_SETTINGS, DEFAULT_POSITION_STYLE, isPositionKind } from './position.ts';

export type Preset = Pick<Drawing, 'style' | 'position'> & { text?: string };
type Template = { name: string; kind: DrawingKind; values: Preset };
const libraryKey = 'drawing-templates-v1';
const defaultKey = (kind: DrawingKind) => 'drawing-default:' + kind;

export function drawingDefaults(kind: DrawingKind): Preset {
  const base = isPositionKind(kind) ? { style: { ...DEFAULT_POSITION_STYLE }, position: { ...DEFAULT_POSITION_SETTINGS } }
    : isFib(kind) ? { style: { ...DEFAULT_DRAWING_STYLE, fib: initialFib(kind) } }
    : kind === 'zone' ? { style: zoneStyle } : kind === 'note' ? { style: noteStyle }
    : kind === 'marker' ? { style: markerStyle } : {};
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
