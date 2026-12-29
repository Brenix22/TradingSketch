import { openDialog } from './input-focus.mts';
import { translate as uiText, phrase as uiPhrase, localizedMarkup as uiMarkup } from './i18n.ts';
import { preferences } from './preferences.ts';
import type { Chart } from 'klinecharts';
import { opaqueColor } from './chart-colors.mts';
import { setSwatch, swatchColor } from './drawing-palette.mts';

const defaults = {
  previousClose: false,
  body: true, bodyUp: '#089981', bodyDown: '#f23645',
  border: true, borderUp: '#089981', borderDown: '#f23645',
  wick: true, wickUp: '#089981', wickDown: '#f23645',
  precision: 'auto' as number | 'auto',
  timezone: 'UTC',
  backgroundType: 'solid' as 'solid' | 'gradient',
  background: '#ffffff', backgroundBottom: '#fafafa',
  gridHorizontal: true, gridHorizontalColor: '#f0f3fa',
  gridVertical: true, gridVerticalColor: '#f0f3fa',
  separator: '#262626',
  crosshair: true, crosshairColor: '#999999', crosshairStyle: 'dashed' as 'solid' | 'dashed',
  watermark: 'none' as 'none' | 'symbol' | 'demo',
  watermarkColor: '#728094',
  scaleColor: '#686868', scaleSize: 12, scaleLines: false, scaleLineColor: '#bbbbbb', reverseIndicatorScale: false,
  marginTop: 20, marginBottom: 10,
  ohlc: true, navigation: 'hover' as 'hover' | 'hide'
};

export type ChartAppearance = typeof defaults;
export const CHART_FONT = '"Segoe UI", Arial, sans-serif';
type Setting = keyof ChartAppearance;
type Choice = readonly [value: string, label: string];

const preferenceKey = 'chart-appearance';
const paletteVersion = 6;
const pricePane = 'candle_pane';
const resolutions: Choice[] = [['auto', uiText('По умолчанию')], ...Array.from({ length: 9 },
  (_, digits) => [String(digits), String(digits)] as const)];
const timeZones: Choice[] = [
  ['UTC', 'UTC'], ['Europe/Moscow', uiText('Москва')], ['Europe/London', uiText('Лондон')], ['Europe/Berlin', uiText('Берлин')],
  ['America/New_York', uiText('Нью-Йорк')], ['America/Chicago', uiText('Чикаго')], ['America/Los_Angeles', uiText('Лос-Анджелес')],
  ['Asia/Dubai', uiText('Дубай')], ['Asia/Singapore', uiText('Сингапур')], ['Asia/Tokyo', uiText('Токио')], ['Australia/Sydney', uiText('Сидней')]
];
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
if (localZone && !timeZones.some(([zone]) => zone === localZone)) timeZones.push([localZone, uiPhrase`Системный (${localZone})`]);

const choices: Partial<Record<Setting, Choice[]>> = {
  precision: resolutions,
  timezone: timeZones,
  backgroundType: [['solid', uiText('Сплошной')], ['gradient', uiText('Вертикальный градиент')]],
  crosshairStyle: [['solid', uiText('Сплошной')], ['dashed', uiText('Пунктир')]],
  watermark: [['none', uiText('Нет')], ['symbol', uiText('Тикер')], ['demo', uiText('Демоданные')]],
  navigation: [['hover', uiText('При наведении или фокусе')], ['hide', uiText('Скрыты')]]
};
const ranges: Partial<Record<Setting, [number, number]>> = {
  precision: [0, 8], scaleSize: [9, 24], marginTop: [0, 40], marginBottom: [0, 40]
};
const settingNames = Object.keys(defaults) as Setting[];

function readSetting(key: Setting, value: unknown): ChartAppearance[Setting] {
  const fallback = defaults[key];
  if (typeof fallback === 'boolean') return typeof value === 'boolean' ? value : fallback;
  if (key in ranges && (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)))) {
    const number = Number(value);
    const [from, to] = ranges[key]!;
    return Number.isFinite(number) ? Math.max(from, Math.min(to, Math.trunc(number))) : fallback;
  }
  if (typeof fallback === 'string' && fallback.startsWith('#')) {
    return typeof value === 'string' && /^#[\da-f]{6}([\da-f]{2})?$/i.test(value) ? value : fallback;
  }
  return choices[key]?.some(([choice]) => choice === value) ? value as string : fallback;
}

export function normalizeAppearance(raw: unknown): ChartAppearance {
  const values = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  return Object.fromEntries(settingNames.map(key => [key, readSetting(key, values[key])])) as ChartAppearance;
}

export function loadAppearance(raw: unknown): ChartAppearance {
  const result = normalizeAppearance(raw);
  if (!raw || typeof raw !== 'object') return result;
  const version = 'paletteVersion' in raw ? raw.paletteVersion : 1;
  // Version 5 saved automatic inversion and explicit inversion the same way.
  if (version === 5) return { ...result, reverseIndicatorScale: defaults.reverseIndicatorScale };
  if (version === 4) {
    if (result.background !== defaults.background || result.backgroundType !== defaults.backgroundType) return result;
    if (result.separator.toLowerCase() === '#bbbbbb') result.separator = defaults.separator;
    if (result.crosshairColor.toLowerCase() === '#657386') result.crosshairColor = defaults.crosshairColor;
    if (result.scaleSize === 11) result.scaleSize = defaults.scaleSize;
    if (result.scaleLineColor.toLowerCase() === defaults.scaleLineColor) result.scaleLines = defaults.scaleLines;
    return result;
  }
  if (version !== 1 && version !== 2 && version !== 3) return result;
  const up = version === 3 ? '#4c847d' : '#61c6a8';
  const down = version === 3 ? '#af5060' : '#e38c82';
  const oldColors = { ...(version === 3 ? {
    background: '#171924', backgroundBottom: '#131521', gridHorizontalColor: '#20222e',
    gridVerticalColor: '#191b26', separator: '#292c3b', scaleColor: '#b6b6b6', scaleLineColor: '#292c3b'
  } : version === 2 ? {
    background: '#000000', backgroundBottom: '#101010', gridHorizontalColor: '#232323',
    gridVerticalColor: '#1a1a1a', separator: '#333333', scaleColor: '#b6b6b6', scaleLineColor: '#393939'
  } : {
    background: '#121a17', backgroundBottom: '#101c18', gridHorizontalColor: '#2b3933',
    gridVerticalColor: '#25322c', separator: '#2c3d34', scaleColor: '#aab9ae', scaleLineColor: '#35453d'
  }), bodyUp: up, borderUp: up, wickUp: up, bodyDown: down, borderDown: down, wickDown: down } as const;
  // Keep foreground contrast for a deliberately customized chart background.
  if ('background' in raw && result.background !== oldColors.background && result.background !== defaults.background) return result;
  if (result.gridHorizontalColor === oldColors.gridHorizontalColor) result.gridHorizontal = false;
  if (result.gridVerticalColor === oldColors.gridVerticalColor) result.gridVertical = false;
  for (const key of Object.keys(oldColors) as (keyof typeof oldColors)[]) {
    if (result[key].toLowerCase() === oldColors[key]) result[key] = defaults[key];
  }
  return result;
}

type Field = { key: Setting; label: string; type: 'checkbox' | 'color' | 'number' | 'select' };
type Row = { label: string; fields: Field[] };
type Group = { heading: string; rows: Row[] };
type Section = { label: string; groups: Group[] };
const field = (key: Setting, label: string, type: Field['type']): Field => ({ key, label, type });
const single = (key: Setting, label: string, type: Field['type']): Row => ({ label, fields: [field(key, label, type)] });
const candleParts: [label: string, enabled: Setting, up: Setting, down: Setting][] = [
  [uiText('Тело'), 'body', 'bodyUp', 'bodyDown'],
  [uiText('Границы'), 'border', 'borderUp', 'borderDown'],
  [uiText('Тени'), 'wick', 'wickUp', 'wickDown']
];
const gridParts: [label: string, enabled: Setting, color: Setting][] = [
  [uiText('Горизонтальные линии сетки'), 'gridHorizontal', 'gridHorizontalColor'],
  [uiText('Вертикальные линии сетки'), 'gridVertical', 'gridVerticalColor']
];
const sections: Section[] = [
  { label: uiText('Свечи'), groups: [
    { heading: uiText('Цвета свечей'), rows: [
      single('previousClose', uiText('Сравнивать с предыдущей ценой закрытия'), 'checkbox'),
      ...candleParts.map(([label, enabled, up, down]) => ({ label, fields: [
        field(enabled, uiPhrase`Показывать: ${label.toLowerCase()}`, 'checkbox'),
        field(up, uiPhrase`${label} растущей свечи`, 'color'), field(down, uiPhrase`${label} падающей свечи`, 'color')
      ] }))
    ] },
    { heading: uiText('Цена и время'), rows: [single('precision', uiText('Точность цены'), 'select'), single('timezone', uiText('Часовой пояс'), 'select')] }
  ] },
  { label: uiText('Оформление'), groups: [
    { heading: uiText('Область графика'), rows: [
      { label: uiText('Фон'), fields: [
        field('backgroundType', uiText('Тип фона'), 'select'), field('background', uiText('Цвет фона'), 'color'),
        field('backgroundBottom', uiText('Нижний цвет градиента'), 'color')
      ] },
      ...gridParts.map(([label, enabled, color]) => ({ label, fields: [
        field(enabled, uiPhrase`Показывать: ${label.toLowerCase()}`, 'checkbox'), field(color, uiPhrase`Цвет: ${label.toLowerCase()}`, 'color')
      ] })),
      single('separator', uiText('Разделители панелей'), 'color'),
      { label: uiText('Перекрестие'), fields: [
        field('crosshair', uiText('Показывать перекрестие'), 'checkbox'), field('crosshairColor', uiText('Цвет перекрестия'), 'color'),
        field('crosshairStyle', uiText('Стиль линий перекрестия'), 'select')
      ] },
      { label: uiText('Водяной знак'), fields: [
        field('watermark', uiText('Содержимое водяного знака'), 'select'), field('watermarkColor', uiText('Цвет водяного знака'), 'color')
      ] }
    ] }
  ] },
  { label: uiText('Шкалы и отображение'), groups: [
    { heading: uiText('Шкалы'), rows: [
      { label: uiText('Подписи шкал'), fields: [
        field('scaleColor', uiText('Цвет подписей шкал'), 'color'), field('scaleSize', uiText('Размер шрифта шкал в пикселях'), 'number')
      ] },
      { label: uiText('Деления шкалы времени'), fields: [
        field('scaleLines', uiText('Показывать деления шкалы времени'), 'checkbox'), field('scaleLineColor', uiText('Цвет делений шкалы времени'), 'color')
      ] },
      single('reverseIndicatorScale', uiText('Инвертировать шкалы индикаторов'), 'checkbox'),
      single('marginTop', uiText('Отступ сверху (%)'), 'number'), single('marginBottom', uiText('Отступ снизу (%)'), 'number')
    ] },
    { heading: uiText('Элементы управления'), rows: [single('ohlc', uiText('Показывать цены OHLC и объём'), 'checkbox'),
      single('navigation', uiText('Кнопки навигации'), 'select')] }
  ] }
];

function buildDialog(): {
  dialog: HTMLDialogElement; form: HTMLFormElement; reset: HTMLButtonElement;
  inputs: Map<Setting, HTMLInputElement | HTMLSelectElement>;
} {
  const dialog = document.createElement('dialog');
  dialog.className = 'appearance-dialog';
  dialog.id = 'appearance-dialog';
  dialog.setAttribute('aria-labelledby', 'appearance-title');
  dialog.innerHTML = uiMarkup(`
    <form class="appearance-form">
      <header class="appearance-heading">
        <h2 id="appearance-title">Настройки графика</h2>
        <button class="appearance-close" type="button" aria-label="Закрыть настройки графика">×</button>
      </header>
      <nav class="appearance-tabs" role="tablist" aria-label="Разделы настроек графика"></nav>
      <div class="appearance-body"></div>
      <footer class="appearance-footer">
        <button class="appearance-reset" type="button">По умолчанию</button>
        <div>
          <button class="appearance-cancel" type="button">Отмена</button>
          <button class="appearance-apply" type="submit">Применить</button>
        </div>
      </footer>
    </form>`);
  const form = dialog.querySelector('form')!;
  const tabs = Array.from(sections, ({ label }, index) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `appearance-tab-${index}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `appearance-panel-${index}`);
    tab.textContent = label;
    dialog.querySelector('.appearance-tabs')!.append(tab);
    return tab;
  });
  const inputs = new Map<Setting, HTMLInputElement | HTMLSelectElement>();
  const panels = sections.map(({ groups }, index) => {
    const panel = document.createElement('section');
    panel.id = `appearance-panel-${index}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tabs[index].id);
    groups.forEach(({ heading, rows }) => {
      const title = document.createElement('h3');
      title.textContent = heading;
      panel.append(title);
      for (const row of rows) {
        const container = document.createElement('div');
        container.className = 'appearance-row';
        const label = document.createElement(row.fields.length === 1 ? 'label' : 'span');
        if (label instanceof HTMLLabelElement) label.htmlFor = `appearance-${row.fields[0].key}`;
        label.textContent = row.label;
        const controls = document.createElement('div');
        controls.className = 'appearance-controls';
        for (const { key, type, label } of row.fields) {
          const input = document.createElement(type === 'select' ? 'select' : 'input');
          input.id = `appearance-${key}`;
          input.setAttribute('aria-label', label);
          input.title = label;
          if (input instanceof HTMLSelectElement) {
            for (const [value, caption] of choices[key]!) input.add(new Option(caption, value));
          } else {
            input.type = type;
            if (type === 'number') {
              const [minimum, maximum] = ranges[key]!;
              input.min = String(minimum);
              input.max = String(maximum);
            }
          }
          controls.append(input);
          inputs.set(key, input);
        }
        container.append(label, controls);
        panel.append(container);
      }
    });
    dialog.querySelector('.appearance-body')!.append(panel);
    return panel;
  });
  const selectTab = (index: number) => {
    tabs.forEach((tab, current) => {
      tab.setAttribute('aria-selected', String(current === index));
      tab.tabIndex = current === index ? 0 : -1;
      panels[current].hidden = current !== index;
    });
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => selectTab(index));
    tab.addEventListener('keydown', event => {
      const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length : undefined;
      if (next === undefined) return;
      event.preventDefault();
      selectTab(next);
      tabs[next].focus();
    });
  });
  selectTab(0);
  dialog.querySelector('.appearance-close')!.addEventListener('click', () => dialog.close());
  dialog.querySelector('.appearance-cancel')!.addEventListener('click', () => dialog.close());
  document.body.append(dialog);
  return { dialog, form, inputs, reset: dialog.querySelector('.appearance-reset')! };
}

export function mountAppearance(chart: Chart, chartHost: HTMLElement, onChange?: (appearance: ChartAppearance) => void) {
  let raw: unknown;
  try { raw = JSON.parse(preferences.getItem(preferenceKey) ?? 'null'); } catch { raw = null; }
  let settings = loadAppearance(raw);
  const persist = () => preferences.setItem(preferenceKey, JSON.stringify({ ...settings, paletteVersion }));
  if (raw && typeof raw === 'object' && (!('paletteVersion' in raw) || [1, 2, 3, 4, 5].includes(Number(raw.paletteVersion)))) persist();
  let currentSymbol = '';
  let isDemo = false;
  const { dialog, form, inputs, reset } = buildDialog();
  const canvas = chartHost.parentElement ?? chartHost;
  const shell = chartHost.closest<HTMLElement>('.chart-shell') ?? canvas;
  let priceScale: HTMLElement | null = null;
  let scaleFrame: number | undefined;
  const scaleOffset = '--appearance-scale-offset';
  const scaleObserver = new ResizeObserver(([entry]) => {
    if (entry?.target !== priceScale) return;
    if (scaleFrame !== undefined) cancelAnimationFrame(scaleFrame);
    const offset = `${entry.contentRect.width}px`;
    // The offset can resize the observed OHLC legend. Apply it outside this observer delivery.
    scaleFrame = requestAnimationFrame(() => {
      scaleFrame = undefined;
      if (shell.style.getPropertyValue(scaleOffset) !== offset) shell.style.setProperty(scaleOffset, offset);
    });
  });
  const watermark = document.createElement('div');
  watermark.className = 'appearance-watermark';
  watermark.setAttribute('aria-hidden', 'true');
  canvas.insertBefore(watermark, chartHost === canvas ? canvas.firstChild : chartHost);

  function updateBackgroundOptions() {
    const bottom = inputs.get('backgroundBottom')!;
    bottom.hidden = inputs.get('backgroundType')!.value !== 'gradient';
  }

  function fill(values: ChartAppearance) {
    for (const [key, input] of inputs) {
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = Boolean(values[key]);
      else if (input instanceof HTMLInputElement && input.type === 'color') setSwatch(input,String(values[key]));
      else input.value = String(values[key]);
    }
    updateBackgroundOptions();
  }

  function readDraft(): ChartAppearance {
    return normalizeAppearance(Object.fromEntries([...inputs].map(([key, input]) => [key,
      input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked
        : input instanceof HTMLInputElement && input.type === 'color' ? swatchColor(input) : input.value])));
  }

  function updateWatermark() {
    watermark.textContent = settings.watermark === 'symbol' ? currentSymbol
      : settings.watermark === 'demo' && isDemo ? uiText('Демоданные') : '';
    watermark.hidden = !watermark.textContent;
  }

  function resetPriceScale(): void {
    chart.overrideYAxis({ paneId: pricePane });
  }

  function apply() {
    const { body, border, wick, scaleColor, scaleSize, scaleLines, scaleLineColor } = settings;
    const axis = {
      axisLine: { show: false },
      tickLine: { show: scaleLines, color: scaleLineColor },
      tickText: { color: scaleColor, size: scaleSize }
    };
    const line = { show: settings.crosshair, color: settings.crosshairColor, style: settings.crosshairStyle };
    const compareRule = settings.previousClose ? 'previous_close' : 'current_open';
    const noChangeColor = '#8295a8';
    const surface = opaqueColor(settings.background);
    const badgeSurface = settings.backgroundType === 'gradient'
      ? opaqueColor(opaqueColor(settings.backgroundBottom) + '80', surface) : surface;
    // Keep the divider and its resize handle, with no more than 24% ink.
    const divider = settings.separator.slice(0, 7) + Math.min(61, parseInt(settings.separator.slice(7) || 'ff', 16)).toString(16).padStart(2, '0');
    chart.setStyles({
      candle: { priceMark: { last: { compareRule, upColor: opaqueColor(settings.bodyUp,badgeSurface),
        downColor: opaqueColor(settings.bodyDown,badgeSurface), noChangeColor } }, bar: {
        compareRule,
        upColor: body ? settings.bodyUp : 'transparent',
        downColor: body ? settings.bodyDown : 'transparent',
        noChangeColor: body ? noChangeColor : 'transparent',
        upBorderColor: border ? settings.borderUp : 'transparent',
        downBorderColor: border ? settings.borderDown : 'transparent',
        noChangeBorderColor: border ? noChangeColor : 'transparent',
        upWickColor: wick ? settings.wickUp : 'transparent',
        downWickColor: wick ? settings.wickDown : 'transparent',
        noChangeWickColor: wick ? noChangeColor : 'transparent'
      } },
      grid: {
        horizontal: { show: settings.gridHorizontal, color: settings.gridHorizontalColor },
        vertical: { show: settings.gridVertical, color: settings.gridVerticalColor }
      },
      separator: { size: 1, fill: true, color: divider },
      crosshair: { show: settings.crosshair, horizontal: { line }, vertical: { line } },
      xAxis: axis,
      yAxis: { ...axis, tickLine: { ...axis.tickLine, show: false } }
    });

    chart.overrideYAxis({ paneId: pricePane, position: 'right', scrollZoomEnabled: true,
      gap: { top: settings.marginTop / 100, bottom: settings.marginBottom / 100 } });
    const scale = chart.getDom(pricePane, 'yAxis');
    if (scale && scale !== priceScale) {
      priceScale?.removeEventListener('dblclick', resetPriceScale);
      scale.dataset.priceScale = 'right';
      scale.addEventListener('dblclick', resetPriceScale);
      scaleObserver.disconnect();
      if (scaleFrame !== undefined) {
        cancelAnimationFrame(scaleFrame);
        scaleFrame = undefined;
      }
      priceScale = scale;
      scaleObserver.observe(scale);
    }
    if (chart.getTimezone() !== settings.timezone) chart.setTimezone(settings.timezone);

    canvas.style.background = settings.backgroundType === 'gradient'
      ? `linear-gradient(${settings.background}, ${settings.backgroundBottom})` : settings.background;
    watermark.style.color = settings.watermarkColor;
    canvas.style.setProperty('--appearance-scale-text', settings.scaleColor);
    canvas.classList.toggle('appearance-no-ohlc', !settings.ohlc);
    document.getElementById('latest')?.setAttribute('data-navigation', settings.navigation);
    document.getElementById('chart-navigation')?.setAttribute('data-navigation', settings.navigation);
    updateWatermark();
  }


  inputs.get('backgroundType')!.addEventListener('change', updateBackgroundOptions);
  reset.addEventListener('click', () => fill(defaults));
  form.addEventListener('submit', event => {
    event.preventDefault();
    settings = readDraft();
    persist();
    apply();
    dialog.close();
    onChange?.(settings);
  });
  apply();

  return {
    get settings() { return settings; },
    restore(next: ChartAppearance) {
      settings = normalizeAppearance(next);
      persist();
      apply();
      onChange?.(settings);
    },
    setInstrument(symbol: string, simulated: boolean) {
      currentSymbol = symbol;
      isDemo = simulated;
      updateWatermark();
    },
    open() {
      if (dialog.open) return;
      fill(settings);
      openDialog(dialog);
      dialog.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    }
  };
}
