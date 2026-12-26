import { localizedMarkup as uiMarkup, translate as uiText } from './i18n.ts';
import { preferences } from './preferences.ts';
import { DEFAULT_GRID, intervalLabel, intervalTitle, listedIntervals } from './timeframes.ts';
import { setSwatch, swatchColor } from './drawing-palette.mts';
import { initialExtent, initialFib, isFib, supportsExtent, visibleOnInterval } from './drawing-settings.ts';
import { isInterval, DEFAULT_DRAWING_STYLE, type Interval, type DrawingKind, type DrawingStyle, type FibSettings } from './model.ts';

export function mountLevelControls(root: HTMLElement) {
  root.innerHTML = uiMarkup(`
    <fieldset id="fib-options"><legend>Уровни Фибоначчи</legend>
      <div class="fib-guide">
        <label><input id="fib-guide" type="checkbox"> Линия тренда</label>
        <input id="fib-guide-color" type="color" aria-label="Цвет линии тренда">
        <select id="fib-guide-width" aria-label="Толщина линии тренда">${Array.from({length:8}, (_,i) => '<option value="'+(i+1)+'">'+(i+1)+' пикс.</option>').join('')}</select>
        <select id="fib-guide-dash" aria-label="Стиль линии тренда"><option value="solid">Сплошная</option><option value="dashed">Штриховая</option><option value="dotted">Пунктирная</option></select>
      </div>
      <div id="level-stroke-controls"></div>
      <div id="extent-place"></div>
      <div class="fib-format"><label><input id="fib-reverse" type="checkbox"> Развернуть</label>
        <label><input id="fib-percent" type="checkbox"> Уровни в процентах</label></div>
      <div id="fib-levels"></div>
    </fieldset>
    <label id="extent-field">Продлить линии <select id="drawing-extent"><option value="none">Не продлевать</option>
      <option value="left">Влево</option><option value="right">Вправо</option><option value="both">В обе стороны</option></select></label>`);
  const get = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
  const levels = get('fib-levels');
  const intervals = get('drawing-intervals');
  const extra=document.createElement('details');
  extra.innerHTML=uiMarkup('<summary>Другие интервалы</summary>');
  const checks=new Map<Interval,HTMLInputElement>();
  let prior:Interval[]|undefined;
  function addInterval(interval:Interval) {
    if (checks.has(interval)) return;
    const label = document.createElement('label');
    const check = document.createElement('input'); check.type = 'checkbox'; check.value = interval;
    label.title=intervalTitle(interval);
    checks.set(interval,check);
    label.append(check, intervalLabel(interval));
    (DEFAULT_GRID.includes(interval)?intervals:extra).append(label);
  }
  intervals.append(extra);
  const guide = get<HTMLInputElement>('fib-guide');
  const guideColor = get<HTMLInputElement>('fib-guide-color');
  const guideWidth = get<HTMLSelectElement>('fib-guide-width');
  const guideDash = get<HTMLSelectElement>('fib-guide-dash');
  const reverse = get<HTMLInputElement>('fib-reverse');
  const percent = get<HTMLInputElement>('fib-percent');
  const extent = get<HTMLSelectElement>('drawing-extent');
  const levelRows: { row: HTMLElement; enabled: HTMLInputElement; ratio: HTMLInputElement; color: HTMLInputElement }[] = [];
  for (let i = 0; i < 24; i++) {
    const row = document.createElement('div'); row.className = 'fib-level';
    const input = (type: string, field: string) => {
      const el = document.createElement('input'); el.type = type;
      el.setAttribute('aria-label', field + uiText(' уровня ') + (i + 1)); row.append(el); return el;
    };
    const enabled = input('checkbox',uiText('Видимость')), ratio = input('number',uiText('Коэффициент')), color = input('color',uiText('Цвет'));
    ratio.step = 'any'; ratio.required = true;
    color.addEventListener('input', () => { color.dataset.custom = 'true'; });
    color.addEventListener('change', () => { color.dataset.custom = 'true'; });
    levels.append(row); levelRows.push({ row, enabled, ratio, color });
  }

  function apply(kind: DrawingKind, style: Partial<DrawingStyle>) {
    get('fib-options').hidden = !isFib(kind);
    get<HTMLFieldSetElement>('fib-options').disabled = !isFib(kind);
    const extentField = get('extent-field');
    if (isFib(kind)) get('extent-place').append(extentField); else root.append(extentField);
    extentField.hidden = !supportsExtent(kind); extent.value = style.extent ?? initialExtent(kind);
    prior=style.intervals;
    const active=preferences.getItem('interval');
    for (const interval of listedIntervals(isInterval(active)?active:undefined)) addInterval(interval);
    for (const [k,check] of checks) check.checked=visibleOnInterval(prior,k);
    if (!isFib(kind)) return;
    const fib = style.fib ?? initialFib(kind, true);
    guide.checked = fib.guide; setSwatch(guideColor, fib.guideColor); guideWidth.value = String(fib.guideWidth);
    guideDash.value = fib.guideDash; reverse.checked = fib.reverse; percent.checked = fib.percent;
    levelRows.forEach(({row, enabled, ratio, color}, i) => {
      const level = fib.levels[i]; row.hidden = !level; ratio.disabled = !level;
      if (!level) return;
      enabled.checked = level.enabled; ratio.value = String(level.ratio);
      color.dataset.custom = String(!!level.color); setSwatch(color,level.color ?? style.stroke ?? DEFAULT_DRAWING_STYLE.stroke);
    });
  }

  function read(kind: DrawingKind, stroke: string): Partial<DrawingStyle> {
    const selected=[...checks].filter(([,check])=>check.checked).map(([k])=>k);
    const unchanged=[...checks].every(([k,check])=>check.checked===visibleOnInterval(prior,k));
    const style: Partial<DrawingStyle> = { intervals: unchanged ? prior : selected.length===checks.size ? undefined
      : [...selected,...(prior??[]).filter(k=>!checks.has(k))] };
    if (supportsExtent(kind)) style.extent = extent.value as DrawingStyle['extent'];
    if (!isFib(kind)) return style;
    const fib: FibSettings = { guide: guide.checked, guideColor: swatchColor(guideColor), guideWidth: Number(guideWidth.value),
      guideDash: guideDash.value as DrawingStyle['dash'], reverse: reverse.checked, percent: percent.checked,
      levels: levelRows.filter(({row}) => !row.hidden).map(({ enabled, ratio, color }) => {
        if (!Number.isFinite(ratio.valueAsNumber)) throw new Error(uiText('Введите числовой коэффициент для каждого уровня Фибоначчи.'));
        if (color.dataset.custom !== 'true') setSwatch(color,stroke);
        return { enabled: enabled.checked, ratio: ratio.valueAsNumber, ...(color.dataset.custom === 'true' ? { color: swatchColor(color) } : {}) };
      }) };
    return { ...style, fib };
  }
  return { apply, read };
}

export function mountInspectorTabs(form: HTMLFormElement) {
  const tabs = Array.from(form.querySelectorAll<HTMLButtonElement>('[role=tab]'));
  function select(tab: HTMLButtonElement, focus = true) {
    for (const item of tabs) {
      item.setAttribute('aria-selected', String(item === tab)); item.tabIndex = item === tab ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')!)!.hidden = item !== tab;
    }
    form.querySelector('.inspector-scroll')!.scrollTop = 0;
    if (focus) tab.focus();
  }
  tabs.forEach(tab => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', event => {
      const visible = tabs.filter(t => !t.hidden), i = visible.indexOf(tab);
      const next = { ArrowLeft: (i+visible.length-1)%visible.length, ArrowRight: (i+1)%visible.length, Home: 0, End: visible.length-1 }[event.key];
      if (next !== undefined) { event.preventDefault(); select(visible[next]); }
    });
  });
  form.addEventListener('invalid', event => {
    const panel = (event.target as HTMLElement).closest('[role=tabpanel]');
    const tab = tabs.find(t => t.getAttribute('aria-controls') === panel?.id);
    if (tab && panel?.hasAttribute('hidden')) select(tab, false);
  }, true);
  return () => select(tabs.find(tab => !tab.hidden)!, false);
}
