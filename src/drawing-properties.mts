import { openDialog, touchWeb } from './input-focus.mts';
import { translate as uiText, phrase as uiPhrase, appLocale, localizedMarkup as uiMarkup } from './i18n.ts';
import { DRAWING_TOOLS } from './drawing-tools.ts';
import { setSwatch, swatchColor, translucent } from './drawing-palette.mts';
import { displayedMarketError as marketError } from './market-errors.ts';
import { drawingDefaults, mountTemplates, saveDefault } from './drawing-templates.mts';
import { mountInspectorTabs, mountLevelControls } from './drawing-inspector.mts';
import { isFib, noteSettings, noteStyle, zoneSettings } from './drawing-settings.ts';
import { DEFAULT_DRAWING_STYLE, DRAWING_ANCHORS, type Anchor, type Drawing, type DrawingStyle, type Instrument,
  type PositionSettings } from './model.ts';
import { calculatePosition, DEFAULT_POSITION_SETTINGS, isPositionKind, normalizePositionAnchors, positionSpec } from './position.ts';

const get = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const tools = new Map(DRAWING_TOOLS.map(tool => [tool.id, tool]));
const number = new Intl.NumberFormat(appLocale, { maximumFractionDigits: 8 });
const ratio = new Intl.NumberFormat(appLocale, { maximumFractionDigits: 2 });
const styleDefaults: DrawingStyle = { ...DEFAULT_DRAWING_STYLE, fontSize: 12, labels: true,
  riskColor: '#df827a', rewardColor: '#64c4a7' };

type Properties = { name: string; text: string; anchors: Anchor[]; style: DrawingStyle; position?: PositionSettings };
type DrawingEditor = {
  save: (item: Drawing, values: Properties, placement: boolean) => Promise<void>;
  preview: (item: Drawing, values: Partial<Properties>) => void;
  clearPreview: (item: Drawing) => void;
  instrument: () => Instrument;
};

export function positionSummary(drawing: Drawing, instrument: Instrument): [string, string][] {
  if (!isPositionKind(drawing.kind)) return [];
  const spec = positionSpec(instrument);
  const settings = drawing.position ?? DEFAULT_POSITION_SETTINGS;
  const result = calculatePosition(drawing.kind, drawing.anchors, settings, spec);
  const amount = (value: number) => `${number.format(value)} ${spec.currency}`;
  const entries: [string, string][] = [
    [uiText('Количество'), number.format(result.quantity)], [uiText('Риск'), amount(result.monetaryRisk)],
    [uiText('Валовая прибыль'), amount(result.grossProfit)], [uiText('Прибыль / риск'), `${ratio.format(result.rewardToRisk)}:1`]
  ];
  if (settings.feePercent > 0) entries.push([uiText('Чистая прибыль'), amount(result.netProfit)],
    [uiText('Комиссии при выходе по стопу'), amount(result.stopFees)], [uiText('Комиссии при выходе по цели'), amount(result.targetFees)]);
  return entries;
}

export function renderSummary(target: HTMLElement, entries: readonly [string, string][]): void {
  // Keep stable nodes during pointer drags so the summary can update without relayout on every event.
  if (target.children.length !== entries.length) {
    target.replaceChildren(...entries.map(() => {
      const item = document.createElement('div');
      item.append(document.createElement('dt'), document.createElement('dd'));
      return item;
    }));
  }
  entries.forEach(([label, value], index) => {
    const item = target.children[index];
    if (item.firstChild!.textContent !== label) item.firstChild!.textContent = label;
    if (item.lastChild!.textContent !== value) item.lastChild!.textContent = value;
  });
}

export function mountDrawingProperties(editor: DrawingEditor) {
  const dialog = get<HTMLDialogElement>('object-dialog');
  const form = get<HTMLFormElement>('object-form');
  const name = get<HTMLInputElement>('object-name');
  const note = get<HTMLTextAreaElement>('object-note');
  const opacity = get<HTMLInputElement>('object-opacity');
  const fields = get('object-anchor-fields');
  const pathActions = document.createElement('div');
  pathActions.className = 'path-anchor-actions';
  const addPoint = document.createElement('button');
  const removePoint = document.createElement('button');
  addPoint.type = removePoint.type = 'button';
  addPoint.textContent = uiText('Добавить точку');
  removePoint.textContent = uiText('Удалить последнюю');
  pathActions.append(addPoint, removePoint);
  fields.after(pathActions);
  const feedback = get('object-error');
  const submit = form.querySelector<HTMLButtonElement>('.dialog-save')!;
  const cancel = get<HTMLButtonElement>('cancel-object-edit');
  const close = get<HTMLButtonElement>('close-object-edit');
  const heading = form.querySelector('h2')!;
  heading.id = 'object-dialog-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  const settings = document.createElement('div');
  settings.className = 'drawing-editor-settings';
  settings.innerHTML = uiMarkup(`
    <fieldset class="drawing-appearance"><legend>Стиль</legend>
      <div class="drawing-style-grid">
        <label>Цвет линии <input id="drawing-line-color" type="color"></label>
        <label>Толщина линии <select id="drawing-line-width">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option>${n}</option>`).join('')}</select></label>
        <label>Стиль линии <select id="drawing-line-style"><option value="solid">Сплошная</option><option value="dashed">Штриховая</option><option value="dotted">Пунктирная</option></select></label>
        <label id="drawing-fill-field">Цвет заливки <input id="drawing-fill-color" type="color"></label>
        <label id="drawing-reward-field">Цвет зоны прибыли <input id="drawing-reward-color" type="color"></label>
        <label id="drawing-risk-field">Цвет зоны риска <input id="drawing-risk-color" type="color"></label>
        <label>Цвет текста <input id="drawing-label-color" type="color"></label>
        <label>Размер текста <input id="drawing-label-size" type="number" min="8" max="30" step="1" required></label>
        <label class="drawing-check"><input id="drawing-labels" type="checkbox"> Показывать подписи</label>
      </div>
      <div id="zone-options" hidden>
        <div id="zone-border" class="zone-middle-row"><span>Граница</span></div>
        <div class="zone-middle-row"><label><input type="checkbox" id="zone-middle"> Средняя линия</label>
          <input id="zone-middle-color" type="color" aria-label="Цвет средней линии">
          <select id="zone-middle-width" aria-label="Толщина средней линии">${[1,2,3,4,5,6,7,8].map(n=>`<option value="${n}">${n} пикс.</option>`).join('')}</select>
          <select id="zone-middle-dash" aria-label="Стиль средней линии"><option value="dashed">Штриховая</option><option value="solid">Сплошная</option><option value="dotted">Пунктирная</option></select>
        </div><div id="zone-fill-row" class="zone-middle-row"><label><input id="zone-background" type="checkbox"> Фон</label></div>
      </div>
      <div class="drawing-preview" aria-label="Предпросмотр оформления"><span></span><span></span><strong>Подпись объекта</strong></div>
      <div class="drawing-default-actions">
        <button type="button" id="drawing-reset-style">Сбросить настройки инструмента</button>
        <button type="button" id="drawing-save-default">Сохранить стиль по умолчанию</button>
        <span id="drawing-default-status" role="status"></span>
      </div>
    </fieldset>
    <fieldset id="drawing-position-fields" hidden><legend>Расчёт размера позиции</legend>
      <div class="drawing-style-grid">
        <label>Баланс счёта <input id="position-balance" type="number" min="0" step="any" required></label>
        <label>Риск на сделку <select id="position-risk-mode"><option value="fixed">Фиксированная сумма</option><option value="percent">Процент от баланса</option></select></label>
        <label id="position-risk-fixed-field">Сумма риска <input id="position-risk-fixed" type="number" min="0" step="any" required></label>
        <label id="position-risk-percent-field">Риск в процентах <input id="position-risk-percent" type="number" min="0" max="100" step="any" required></label>
        <label>Расчёт количества <select id="position-sizing-mode"><option value="risk">По риску на сделку</option><option value="manual">Количество вручную</option></select></label>
        <label id="position-manual-field">Количество вручную <input id="position-manual" type="number" min="0" step="any" required></label>
        <label>Комиссия за операцию (%) <input id="position-fee" type="number" min="0" max="100" step="any" required></label>
      </div>
      <p class="position-estimate-note" id="position-instrument-rules"></p>
      <dl class="position-output" id="position-properties-summary" aria-label="Расчёт позиции"></dl>
    </fieldset>`);
  get('drawing-settings-mount').append(settings);
  const levelSection = document.createElement('div');
  settings.prepend(levelSection);
  const levelControls = mountLevelControls(levelSection);
  const resetTab = mountInspectorTabs(form);
  settings.querySelector('.drawing-style-grid')!.append(get('object-opacity-field'));
  const sample = settings.querySelector<HTMLElement>('.drawing-preview')!;
  const sampleBands = sample.querySelectorAll('span');
  const sampleText = sample.querySelector('strong')!;
  const positionFields = get<HTMLFieldSetElement>('drawing-position-fields');
  const estimates = get('position-properties-summary');
  const styleInputs = {
    stroke: get<HTMLInputElement>('drawing-line-color'), width: get<HTMLSelectElement>('drawing-line-width'),
    dash: get<HTMLSelectElement>('drawing-line-style'), fill: get<HTMLInputElement>('drawing-fill-color'),
    rewardColor: get<HTMLInputElement>('drawing-reward-color'), riskColor: get<HTMLInputElement>('drawing-risk-color'),
    textColor: get<HTMLInputElement>('drawing-label-color'), fontSize: get<HTMLInputElement>('drawing-label-size'),
    labels: get<HTMLInputElement>('drawing-labels'), fillOpacity: opacity
  };
  const positionInputs = {
    accountBalance: get<HTMLInputElement>('position-balance'), riskMode: get<HTMLSelectElement>('position-risk-mode'),
    riskAmount: get<HTMLInputElement>('position-risk-fixed'), riskPercent: get<HTMLInputElement>('position-risk-percent'),
    sizingMode: get<HTMLSelectElement>('position-sizing-mode'), manualQuantity: get<HTMLInputElement>('position-manual'),
    feePercent: get<HTMLInputElement>('position-fee')
  };
  const z = {
    background: get<HTMLInputElement>('zone-background'), middle: get<HTMLInputElement>('zone-middle'),
    middleColor: get<HTMLInputElement>('zone-middle-color'), middleWidth: get<HTMLSelectElement>('zone-middle-width'),
    middleDash: get<HTMLSelectElement>('zone-middle-dash'), bold: get<HTMLInputElement>('zone-bold'),
    italic: get<HTMLInputElement>('zone-italic'), placement: get<HTMLSelectElement>('zone-placement'), align: get<HTMLSelectElement>('zone-align')
  };
  const noteInputs = {
    background:get<HTMLInputElement>('note-background'), border:get<HTMLInputElement>('note-border'),
    wrap:get<HTMLInputElement>('note-wrap'), bold:get<HTMLInputElement>('note-bold'), italic:get<HTMLInputElement>('note-italic')
  };
  function syncZoneControls() {
    for (const input of [z.middleColor,z.middleWidth,z.middleDash]) input.disabled = !z.middle.checked;
    const noFill = editing?.kind === 'zone' && !z.background.checked;
    styleInputs.fill.disabled = noFill;
    opacity.disabled = noFill;
  }
  let editing: Drawing | undefined;
  let anchors: Anchor[] = [];
  let placement = false;
  let saving = false;
  let returnFocus: HTMLElement | undefined;

  function applyStyle(style: Partial<DrawingStyle> | undefined): void {
    const result = { ...styleDefaults, ...(editing?.kind === 'note' ? noteStyle : {}), ...style };
    for (const [key, input] of Object.entries(styleInputs)) {
      const value = result[key as keyof DrawingStyle];
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = value !== false;
      else if (input instanceof HTMLInputElement && input.type === 'color') setSwatch(input, String(value), ['riskColor','rewardColor','fill'].includes(key) ? result.fillOpacity : 100);
      else input.value = String(value);
    }
    if (editing) levelControls.apply(editing.kind, result);
    const options = style?.zone ?? { ...zoneSettings, middle: false };
    for (const [key, input] of Object.entries(z)) {
      const value = options[key as keyof typeof options];
      if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = value === true;
      else if (input instanceof HTMLInputElement && input.type === 'color') setSwatch(input, String(value));
      else input.value = String(value);
    }
    const textSettings = style?.note ?? noteSettings;
    for (const [key,input] of Object.entries(noteInputs)) input.checked = textSettings[key as keyof typeof noteInputs];
    syncZoneControls();
  }

  function readStyle(): DrawingStyle {
    const { stroke, width, dash, fill, riskColor, rewardColor, textColor, fontSize, labels } = styleInputs;
    syncZoneControls();
    const zone = editing?.kind === 'zone' ? { background:z.background.checked, middle:z.middle.checked, middleColor:swatchColor(z.middleColor),
      middleWidth:Number(z.middleWidth.value), middleDash:z.middleDash.value as DrawingStyle['dash'], bold:z.bold.checked, italic:z.italic.checked,
      align:z.align.value as typeof zoneSettings.align, placement:z.placement.value as typeof zoneSettings.placement } : undefined;
    const note = editing?.kind === 'note' ? { background:noteInputs.background.checked, border:noteInputs.border.checked,
      wrap:noteInputs.wrap.checked, bold:noteInputs.bold.checked, italic:noteInputs.italic.checked } : undefined;
    return { ...levelControls.read(editing!.kind, swatchColor(stroke)), zone, note, stroke: swatchColor(stroke), width: Number(width.value), dash: dash.value as DrawingStyle['dash'], fill: fill.value,
      riskColor: swatchColor(riskColor, opacity.valueAsNumber), rewardColor: swatchColor(rewardColor, opacity.valueAsNumber), textColor: swatchColor(textColor),
      fontSize: fontSize.validity.valid ? fontSize.valueAsNumber : styleDefaults.fontSize,
      labels: labels.checked, fillOpacity: opacity.validity.valid ? opacity.valueAsNumber : styleDefaults.fillOpacity };
  }

  function readPosition(): PositionSettings {
    const { accountBalance, riskMode, riskAmount, riskPercent, sizingMode, manualQuantity, feePercent } = positionInputs;
    return { accountBalance: accountBalance.valueAsNumber, riskMode: riskMode.value as PositionSettings['riskMode'],
      riskAmount: riskAmount.disabled ? DEFAULT_POSITION_SETTINGS.riskAmount : riskAmount.valueAsNumber,
      riskPercent: riskPercent.disabled ? DEFAULT_POSITION_SETTINGS.riskPercent : riskPercent.valueAsNumber,
      sizingMode: sizingMode.value as PositionSettings['sizingMode'],
      manualQuantity: manualQuantity.disabled ? DEFAULT_POSITION_SETTINGS.manualQuantity : manualQuantity.valueAsNumber,
      feePercent: feePercent.valueAsNumber };
  }

  function synchronizeSizingFields(): void {
    for (const [input, field, visible] of [
      [positionInputs.riskAmount, 'position-risk-fixed-field', positionInputs.riskMode.value === 'fixed'],
      [positionInputs.riskPercent, 'position-risk-percent-field', positionInputs.riskMode.value === 'percent'],
      [positionInputs.manualQuantity, 'position-manual-field', positionInputs.sizingMode.value === 'manual']
    ] as const) {
      get(field).hidden = !visible;
      input.disabled = !visible;
    }
  }

  function readProperties(item: Drawing, style: DrawingStyle): Properties {
    const position = isPositionKind(item.kind);
    const points = anchors.map(readAnchor);
    if (points.some(anchor => !Number.isSafeInteger(anchor.timestamp) || anchor.timestamp <= 0 || !Number.isFinite(anchor.value))) {
      throw new Error(uiText('Введите корректные время и цену для каждой точки.'));
    }
    const values = { name: name.value.trim(), text: note.value.trim(), style, anchors: points };
    if (position && isPositionKind(item.kind)) {
      const spec = positionSpec(editor.instrument());
      const normalized = normalizePositionAnchors(item.kind, points, spec);
      const sizing = readPosition();
      calculatePosition(item.kind, normalized, sizing, spec);
      return { ...values, anchors: normalized, position: sizing };
    }
    return values;
  }

  function showError(error?: unknown): void {
    feedback.textContent = error instanceof Error ? marketError(error.message) : '';
    feedback.hidden = !feedback.textContent;
  }

  function preview(): void {
    const item = editing;
    if (!item) return;
    synchronizeSizingFields();
    let style: DrawingStyle;
    try { style = readStyle(); } catch (error) { showError(error); return; }
    const position = isPositionKind(item.kind);
    sample.style.setProperty('--sample-line', `${style.width}px ${style.dash} ${style.stroke}`);
    sampleBands[0].style.background = translucent(position ? style.rewardColor! : style.fill, style.fillOpacity);
    sampleBands[1].style.background = translucent(position ? style.riskColor! : style.fill, style.fillOpacity);
    sampleText.hidden = !style.labels;
    sampleText.style.color = style.textColor;
    sampleText.style.fontSize = `${style.fontSize}px`;
    sampleText.textContent = note.value.trim() || (position ? uiText('Вход') : uiText('Подпись объекта'));
    try {
      const values = readProperties(item, style);
      editor.preview(item, values);
      renderSummary(estimates, positionSummary({ ...item, ...values }, editor.instrument()));
      showError();
    } catch (error) {
      renderSummary(estimates, []);
      showError(error);
    }
  }

  function anchorInput(index: number, key: 'time' | 'price', label: string, value: string): HTMLElement {
    const input = document.createElement('input');
    input.id = `anchor-${key}-${index}`;
    input.type = key === 'time' ? 'datetime-local' : 'number';
    input.step = key === 'time' ? '0.001' : 'any';
    input.value = value;
    input.required = true;
    const cell = document.createElement('label');
    cell.htmlFor = input.id;
    cell.append(label, input);
    return cell;
  }

  function readAnchor(anchor: Anchor, index: number): Anchor {
    const time = get<HTMLInputElement>(`anchor-time-${index}`);
    const price = get<HTMLInputElement>(`anchor-price-${index}`);
    return { timestamp: time ? Date.parse(`${time.value}Z`) : anchor.timestamp, value: price?.valueAsNumber ?? anchor.value };
  }

  function anchorRow(anchor: Anchor, index: number, position: boolean): HTMLElement {
    const row = document.createElement('div');
    row.className = 'object-anchor-row';
    if (!position || index === 0 || index === 3) row.append(anchorInput(index, 'time',
      position ? (index === 0 ? uiText('Начало') : uiText('Конец')) : uiPhrase`Время точки ${index + 1}`, new Date(anchor.timestamp).toISOString().slice(0, -1)));
    if (!position || index !== 3) row.append(anchorInput(index, 'price',
      position ? [uiText('Цена входа'), uiText('Стоп-лосс'), uiText('Тейк-профит')][index] : uiPhrase`Цена точки ${index + 1}`, String(anchor.value)));
    return row;
  }

  function updatePathActions(): void {
    addPoint.disabled = anchors.length >= DRAWING_ANCHORS.path;
    removePoint.disabled = anchors.length <= 2;
  }

  addPoint.addEventListener('click', () => {
    if (editing?.kind !== 'path' || addPoint.disabled) return;
    const index = anchors.length;
    const last = readAnchor(anchors[index - 1], index - 1);
    const previous = readAnchor(anchors[index - 2], index - 2);
    const candidate = last.timestamp + (last.timestamp - previous.timestamp || 300_000);
    const anchor = { timestamp: Number.isFinite(candidate) && candidate > 0 && candidate <= 8.64e15 ? candidate : anchors[index - 1].timestamp,
      value: Number.isFinite(last.value) ? last.value : anchors[index - 1].value };
    anchors.push(anchor);
    fields.append(anchorRow(anchor, index, false));
    updatePathActions();
    if (!touchWeb()) get(`anchor-time-${index}`).focus();
    preview();
  });
  removePoint.addEventListener('click', () => {
    if (editing?.kind !== 'path' || removePoint.disabled) return;
    anchors.pop();
    fields.lastElementChild?.remove();
    updatePathActions();
    if (removePoint.disabled) addPoint.focus();
    preview();
  });

  function open(item: Drawing, draft?: { focus: HTMLElement }): void {
    if (dialog.open) return;
    editing = item;
    anchors = [...item.anchors];
    placement = Boolean(draft);
    returnFocus = draft?.focus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined);
    const tool = tools.get(item.kind);
    const position = isPositionKind(item.kind);
    const filled = Boolean(tool?.filled);
    heading.textContent = position ? uiPhrase`Настройки: ${tool?.label}` : (tool?.label ?? item.kind);
    const grid = settings.querySelector('.drawing-style-grid')!;
    const zone = item.kind === 'zone';
    const chartText = item.kind === 'note';
    dialog.dataset.kind = item.kind;
    submit.textContent = chartText ? uiText('ОК') : uiText('Сохранить рисунок');
    const textTab = chartText || zone || item.kind === 'level' || item.kind === 'horizontalRay';
    get('tab-style').hidden = chartText;
    get('tab-coordinates').hidden = item.kind === 'marker' || (chartText && !placement);
    get('tab-text').hidden = !textTab;
    get('note-options').hidden = get('note-format').hidden = !chartText;
    get('zone-type-controls').hidden = !zone;
    get('zone-options').hidden = !zone;
    sample.hidden = zone;
    const textFields = [styleInputs.textColor,styleInputs.fontSize,styleInputs.labels].map(input=>input.parentElement!);
    (textTab ? get('object-text-style') : grid).append(...textFields);
    textFields[2].hidden = chartText;
    get('object-text-style').append(get('note-format'));
    (textTab ? get('object-text-content') : form.querySelector('.drawing-names')!).append(note.parentElement!);
    (zone ? get('panel-text') : get('panel-style')).append(form.querySelector('.drawing-names')!);
    (chartText ? get('note-background-row') : zone ? get('zone-fill-row') : grid)
      .append(get('drawing-fill-field'), get('object-opacity-field'));
    const lineFields = [styleInputs.stroke, styleInputs.width, styleInputs.dash].map(input => input.parentElement!);
    if (isFib(item.kind)) get('level-stroke-controls').append(...lineFields);
    else if (zone) get('zone-border').append(...lineFields);
    else grid.prepend(...lineFields);
    if (chartText) get('note-border-row').append(lineFields[0]);
    name.value = item.name ?? '';
    name.placeholder = tool?.label ?? item.kind;
    note.value = item.text;
    note.required = chartText;
    get('object-note-label').textContent = chartText ? uiText('Текст на графике') : uiText('Текст подписи');
    get('object-note-label').classList.toggle('sr-only',chartText);
    get('object-opacity-field').hidden = true;
    get('drawing-fill-field').hidden = !chartText && (!filled || position);
    get('drawing-risk-field').hidden = !position;
    get('drawing-reward-field').hidden = !position;
    get('drawing-default-status').textContent = '';
    positionFields.hidden = !position;
    positionFields.disabled = !position;
    for (const [key, input] of Object.entries(positionInputs)) input.value = String((item.position ?? DEFAULT_POSITION_SETTINGS)[key as keyof PositionSettings]);
    if (position) {
      const { tickSize, quantityStep, multiplier, currency } = positionSpec(editor.instrument());
      get('position-instrument-rules').textContent = uiPhrase`Расчёт в ${currency}. Шаг цены ${number.format(tickSize)}, шаг количества ${number.format(quantityStep)}, множитель ${number.format(multiplier)}.`;
    }
    applyStyle(item.style);
    fields.replaceChildren(...(item.kind === 'marker' ? [] : anchors.map((anchor, index) => anchorRow(anchor, index, position))));
    pathActions.hidden = item.kind !== 'path';
    updatePathActions();
    resetTab();
    openDialog(dialog);
    if (placement) {
      get<HTMLButtonElement>('tab-coordinates').click();
      if (!touchWeb()) get('anchor-time-0').focus();
    } else if (chartText) {
      if (!touchWeb()) note.focus();
      if (!touchWeb()) note.select();
    } else get('tab-style').focus();
    preview();
  }

  form.addEventListener('input', preview);
  form.addEventListener('change', preview);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const item = editing;
    if (!item || saving) return;
    saving = true;
    submit.disabled = cancel.disabled = close.disabled = true;
    try {
      await editor.save(item, readProperties(item, readStyle()), placement);
      dialog.close();
    } catch (error) { showError(error); }
    finally {
      saving = false;
      submit.disabled = cancel.disabled = close.disabled = false;
    }
  });
  get('drawing-save-default').addEventListener('click', () => {
    if (!editing || !styleInputs.fontSize.checkValidity() || !opacity.checkValidity()) return;
    try {
      saveDefault(editing.kind, { style: readStyle() });
      get('drawing-default-status').textContent = uiText('Настройки инструмента сохранены.');
    } catch (error) { showError(error); }
  });
  get('drawing-reset-style').addEventListener('click', () => {
    if (!editing) return;
    applyStyle(drawingDefaults(editing.kind).style);
    get('drawing-default-status').textContent = uiText('Настройки инструмента восстановлены.');
    preview();
  });
  cancel.addEventListener('click', () => dialog.close());
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  const closeTemplates = mountTemplates(get<HTMLButtonElement>('editor-templates'), () => {
    const item = editing;
    if (!item) return;
    return { kind: item.kind, read: () => {
      const values = readProperties(item, readStyle());
      return { style: values.style, position: values.position, text: item.kind === 'note' ? undefined : values.text };
    }, apply: preset => {
      applyStyle(preset.style);
      if (preset.text !== undefined && item.kind !== 'note') note.value = preset.text;
      if (preset.position) for (const [key, input] of Object.entries(positionInputs)) {
        input.value = String(preset.position[key as keyof PositionSettings]);
      }
      preview();
    } };
  });
  dialog.addEventListener('close', () => {
    closeTemplates();
    if (editing) editor.clearPreview(editing);
    editing = undefined;
    if (returnFocus?.isConnected && returnFocus.checkVisibility()) returnFocus.focus();
    else get('edit-object').focus();
  });
  return { open };
}
