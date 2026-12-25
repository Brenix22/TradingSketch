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
    const saved = JSON.parse(localStorage.getItem(defaultKey(kind)) ?? 'null') as Preset | null;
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
  localStorage.setItem(defaultKey(kind), JSON.stringify(preset));
}

export function lastStyle(kind: DrawingKind): Preset {
  const base = drawingDefaults(kind);
  try {
    const saved = JSON.parse(localStorage.getItem('drawing-last:' + kind) ?? 'null') as Preset | null;
    if (saved?.style && validDrawingSettings(saved.style)) return { ...base, ...saved };
  } catch { /* Use tool defaults when a saved preference is unreadable. */ }
  return base;
}

function library(): Template[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(libraryKey) ?? '[]');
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
  localStorage.setItem(libraryKey, JSON.stringify([...current, { name:label, kind, values }]));
  return true;
}

export function removeDrawingTemplate(kind: DrawingKind, name: string): boolean {
  const current = library();
  const remaining = current.filter(item => item.kind !== kind || item.name !== name);
  if (remaining.length === current.length) return false;
  localStorage.setItem(libraryKey, JSON.stringify(remaining));
  return true;
}

export function drawingDefaultTemplate(kind: DrawingKind): Preset {
  const defaults = drawingDefaults(kind);
  return { ...defaults, style: { ...DEFAULT_DRAWING_STYLE, intervals:undefined, extent:initialExtent(kind),
    ...(isFib(kind) ? { fib:initialFib(kind) } : {}), ...defaults.style } };
}

type Context = { kind: DrawingKind; read: () => Preset; apply: (preset: Preset) => void | Promise<void> };

export function mountTemplates(trigger: HTMLButtonElement, context: () => Context | undefined) {
  const menu = document.createElement('div');
  menu.className = 'drawing-template-menu tool-template-menu';
  menu.popover = 'auto';
  menu.setAttribute('aria-label', 'Шаблоны инструментов');
  trigger.after(menu);
  trigger.popoverTargetElement = menu;
  trigger.setAttribute('aria-expanded', 'false');
  menu.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open'))));

  const button = (label: string, action: () => void) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.addEventListener('click', action);
    return b;
  };
  function position() {
    const rect = trigger.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(rect.left, innerWidth - menu.offsetWidth - 6)) + 'px';
    const down = rect.bottom + menu.offsetHeight + 8 <= innerHeight;
    menu.style.top = (down ? rect.bottom + 5 : Math.max(4, rect.top - menu.offsetHeight - 5)) + 'px';
  }

  trigger.addEventListener('click', event => {
    event.preventDefault();
    if (menu.matches(':popover-open')) { menu.hidePopover(); return; }
    const target = context();
    if (!target) return;
    const message = document.createElement('div');
    message.className = 'template-message';
    message.setAttribute('role', 'status');
    const handle = async (action: () => void | Promise<void>) => {
      try { await action(); menu.hidePopover(); trigger.focus(); }
      catch (error) { message.textContent = error instanceof Error ? error.message : 'Не удалось сохранить шаблон.'; }
    };
    const apply = (preset: Preset) => handle(() => target.apply(preset));
    const save = button('Сохранить шаблон как…', () => {
      const name = document.createElement('input');
      name.type = 'text'; name.maxLength = 64; name.placeholder = 'Название шаблона'; name.setAttribute('aria-label', 'Название шаблона');
      const submit = button('Сохранить шаблон', () => {
        const label = name.value.trim();
        if (!label) { name.focus(); return; }
        void handle(() => {
          if (!saveDrawingTemplate(target.kind,label,target.read())) {
            name.focus();
            throw new Error('Шаблон с таким названием уже существует.');
          }
        });
      });
      name.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); submit.click(); }
      });
      menu.replaceChildren(name, submit, makeDefault, message);
      position();
      name.focus();
    });
    const useDefault = button('Применить шаблон по умолчанию', () => {
      void apply(drawingDefaultTemplate(target.kind));
    });
    const makeDefault = button('Сохранить как шаблон по умолчанию', () => void handle(() => saveDefault(target.kind, target.read())));
    let page = 0;
    const render = (direction?: 'previous' | 'next') => {
      const list = drawingTemplates(target.kind);
      const pageSize = Math.max(1, Math.min(10, Math.floor((innerHeight - 180) / 34)));
      const pages = Math.max(1, Math.ceil(list.length / pageSize));
      page = Math.min(page, pages - 1);
      const entries = list.slice(page * pageSize, (page + 1) * pageSize);
      menu.replaceChildren(save, useDefault);
      if (entries.length) menu.append(document.createElement('hr'));
      for (const entry of entries) {
        const row = document.createElement('div');
        row.className = 'template-row';
        const use = button(entry.name, () => void handle(() => target.apply(compatiblePreset(entry.kind, target.kind, entry.values, target.read()))));
        use.title = 'Применить шаблон ' + entry.name;
        const remove = button('', () => {
          try {
            removeDrawingTemplate(target.kind,entry.name);
            render(); save.focus();
          } catch { message.textContent = 'Не удалось удалить шаблон.'; }
        });
        remove.className = 'template-delete';
        remove.innerHTML = '<svg viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5h11m-8-2h5m-7 2 1 10h7l1-10M7.5 7.5v5m3-5v5"/></svg>';
        remove.setAttribute('aria-label', 'Удалить шаблон ' + entry.name);
        remove.title = 'Удалить шаблон ' + entry.name;
        row.append(use, remove); menu.append(row);
      }
      if (pages > 1) {
        const controls = document.createElement('div');
        controls.className = 'template-pages';
        const previous = button('‹', () => { page--; render('previous'); });
        previous.setAttribute('aria-label', 'Предыдущая страница шаблонов');
        previous.disabled = !page;
        const next = button('›', () => { page++; render('next'); });
        next.setAttribute('aria-label', 'Следующая страница шаблонов');
        next.disabled = page === pages - 1;
        const count = document.createElement('span');
        count.textContent = `${page + 1} / ${pages}`;
        controls.append(previous, count, next);
        menu.append(controls);
        if (direction) (direction === 'next' && !next.disabled || previous.disabled ? next : previous).focus();
      }
      menu.append(message);
      position();
    };
    menu.showPopover();
    render();
    save.focus();
  });
  return () => { if (menu.matches(':popover-open')) menu.hidePopover(); };
}
