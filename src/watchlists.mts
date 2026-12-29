import { openDialog, touchWeb } from './input-focus.mts';
import { SOURCE_LABELS } from './localized-market.mts';
import { translate as uiText, localizedMarkup as uiMarkup, phrase as uiPhrase } from './i18n.ts';
import { preferences } from './preferences.ts';
import { instrumentLabel } from './chart-controls.mts';
import {  instrumentParts, type Instrument } from './model.ts';
import { mountWatchlistMenu } from './watchlist-menu.mts';

import { readList, moveWatchlistSymbol, isWatchInstrument, type Section, type ListState, type DropPosition } from './watchlist-model.ts';
export * from './watchlist-model.ts';
const key = 'watchlist-membership';
const displayKey = 'watchlist-display';
const quoteColumns = ['price','change','percent'] as const;
type QuoteColumn = typeof quoteColumns[number];
type DisplayPreferences = { columns: readonly QuoteColumn[]; compact: boolean };
const defaultDisplay: DisplayPreferences = {columns: quoteColumns, compact: true};

function readDisplay(): DisplayPreferences {
  try {
    const saved = JSON.parse(preferences.getItem(displayKey) ?? 'null');
    if (Array.isArray(saved?.columns) && typeof saved.compact === 'boolean') {
      return {columns: quoteColumns.filter(column => saved.columns.includes(column)), compact: saved.compact};
    }
  } catch { /* Use the default columns and format. */ }
  return defaultDisplay;
}

export type WatchCatalog = { searchCatalog: () => Promise<readonly Instrument[]>; rowFor: (instrument: Instrument) => HTMLButtonElement };
export function mountWatchlist(groups: Map<HTMLDetailsElement, HTMLButtonElement[]>, onApply: () => void, catalog: WatchCatalog) {
  const edit = document.querySelector<HTMLButtonElement>('#watchlist-edit')!;
  const empty = document.querySelector<HTMLElement>('#watchlist-empty')!;
  const list = document.getElementById('watchlist')!;
  const panel = document.getElementById('watchlist-panel')!;
  let display = readDisplay();
  function applyDisplay(): void {
    for (const column of quoteColumns) panel.dataset[column] = String(display.columns.includes(column));
    const tracks = {price:'minmax(44px, 1fr)',change:'minmax(38px, .87fr)',percent:'minmax(38px, .82fr)'};
    panel.style.setProperty('--watch-grid', ['minmax(56px, 1.15fr)', ...display.columns.map(column => tracks[column])].join(' '));
  }
  applyDisplay();
  const defaults = [...groups].map(([group, rows],index) => ({
    id: 'group-' + index, name: group.querySelector('summary')!.textContent!,
    symbols: rows.map(row => row.dataset.instrument).filter(isWatchInstrument)
  }));
  let raw: unknown;
  try { raw = JSON.parse(preferences.getItem(key) ?? 'null'); } catch { /* Start with an empty list. */ }
  let saved = readList(raw ? defaults : [], raw);
  let draft = structuredClone(saved);

  function applyPreferences(): void {
    groups.clear();
    list.replaceChildren();
    for (const section of saved.sections) {
      const group = document.createElement('details');
      group.className = 'asset-group';
      group.dataset.section = section.id;
      group.open = !section.collapsed;
      group.addEventListener('toggle', () => {
        if (!groups.has(group) || group.open === !section.collapsed) return;
        if (group.open) delete section.collapsed;
        else section.collapsed = true;
        preferences.setItem(key, JSON.stringify(saved));
      });
      const heading = document.createElement('summary');
      heading.textContent = section.name;
      heading.title = uiText('Меню раздела: правая кнопка мыши или Shift+F10');
      group.append(heading);
      const rows = section.symbols.filter(symbol => saved.visible.includes(symbol)).map(symbol => {
        const row = catalog.rowFor(symbol);
        row.hidden = false;
        row.draggable = true;
        return row;
      });
      groups.set(group, rows);
      group.append(...rows);
      list.append(group);
    }
    empty.hidden = saved.visible.length > 0;
  }
  applyPreferences();
  function commit(next: ListState) {
    preferences.setItem(key, JSON.stringify(next));
    saved = next;
    applyPreferences();
    onApply();
  }
  mountWatchlistMenu(() => saved, commit, catalog, defaults.flatMap(group => group.symbols));

  const dragType = 'application/x-analogue-watchlist';
  let draggedRow: HTMLButtonElement | undefined;
  let highlighted: HTMLElement | undefined;

  function clearIndicator(): void {
    if (highlighted) delete highlighted.dataset.watchDrop;
    highlighted = undefined;
  }

  function finishDrag(): void {
    clearIndicator();
    if (draggedRow) delete draggedRow.dataset.watchDragging;
    draggedRow = undefined;
  }

  function dropTarget(event: DragEvent) {
    if (!draggedRow || !event.dataTransfer?.types.includes(dragType) || !(event.target instanceof Element)) return;
    const group = event.target.closest<HTMLDetailsElement>('.asset-group[data-section]');
    if (!group || !groups.has(group)) return;
    const row = event.target.closest<HTMLButtonElement>('.asset');
    if (row === draggedRow) return;
    const anchor = row?.dataset.instrument;
    const bounds = row?.getBoundingClientRect();
    const position: DropPosition = { section: group.dataset.section!, anchor: isWatchInstrument(anchor) ? anchor : undefined,
      after: Boolean(bounds && event.clientY >= bounds.top + bounds.height / 2) };
    return { position, indicator: row ?? group.querySelector<HTMLElement>('summary')! };
  }

  list.addEventListener('dragstart', event => {
    if (!(event.target instanceof Element) || !event.dataTransfer) return;
    const row = event.target.closest<HTMLButtonElement>('.asset[draggable=true]');
    if (!row || !isWatchInstrument(row.dataset.instrument)) return;
    finishDrag();
    draggedRow = row;
    row.dataset.watchDragging = 'true';
    event.dataTransfer.setData(dragType, row.dataset.instrument);
    event.dataTransfer.effectAllowed = 'move';
  });
  function showDropPosition(event: DragEvent): void {
    const target = dropTarget(event);
    if (!target) { clearIndicator(); return; }
    event.preventDefault();
    event.dataTransfer!.dropEffect = 'move';
    if (highlighted !== target.indicator) clearIndicator();
    highlighted = target.indicator;
    highlighted.dataset.watchDrop = !target.position.anchor ? 'section' : target.position.after ? 'after' : 'before';
  }
  list.addEventListener('dragenter', showDropPosition);
  list.addEventListener('dragover', showDropPosition);
  list.addEventListener('dragleave', event => {
    if (!(event.relatedTarget instanceof Node) || !list.contains(event.relatedTarget)) clearIndicator();
  });
  list.addEventListener('drop', event => {
    const target = dropTarget(event);
    const source = draggedRow;
    const symbol = event.dataTransfer?.getData(dragType);
    finishDrag();
    if (!target || !source || !isWatchInstrument(symbol) || source.dataset.instrument !== symbol) return;
    event.preventDefault();
    const displayed = new Map([...groups.keys()].map(group => [group.dataset.section!,
      [...group.querySelectorAll<HTMLButtonElement>('.asset')].map(row => row.dataset.instrument).filter(isWatchInstrument)]));
    const next = moveWatchlistSymbol(saved, symbol, target.position, displayed);
    if (next === saved) return;
    commit(next);
    const section = source.closest<HTMLDetailsElement>('details');
    (section?.open ? source : section?.querySelector('summary'))?.focus({ preventScroll: true });
  });
  list.addEventListener('dragend', finishDrag);

  const dialog = document.createElement('dialog');
  dialog.id = 'watchlist-dialog';
  dialog.setAttribute('aria-labelledby', 'watchlist-editor-title');
  dialog.innerHTML = uiMarkup(`<form id="watchlist-form">
      <header><h2 id="watchlist-editor-title">Настроить список котировок</h2>
        <button type="button" aria-label="Закрыть настройки списка котировок">×</button></header>
      <div class="settings-scroll">
      <fieldset class="watchlist-display"><legend>Столбцы и формат</legend>
        <div class="watchlist-display-columns">
          <label><input type="checkbox" name="columns" value="price">Цена</label>
          <label><input type="checkbox" name="columns" value="change">Изменение</label>
          <label><input type="checkbox" name="columns" value="percent">Изменение, %</label>
        </div>
        <label>Формат изменения<select name="change-format"><option value="compact">Компактный</option><option value="exact">Точный</option></select></label>
      </fieldset>
      <div id="watchlist-editor"></div></div>
      <div class="dialog-actions"><button type="button" id="watchlist-reset">Сбросить</button><button type="button" id="watchlist-cancel">Отмена</button><button class="dialog-save" type="submit">Применить</button></div>
    </form>`);
  document.body.append(dialog);
  const editor = dialog.querySelector<HTMLElement>('#watchlist-editor')!;
  const columns = [...dialog.querySelectorAll<HTMLInputElement>('input[name=columns]')];
  const format = dialog.querySelector<HTMLSelectElement>('select[name=change-format]')!;
  function showDisplay(preferences: DisplayPreferences): void {
    for (const input of columns) input.checked = preferences.columns.includes(input.value as QuoteColumn);
    format.value = preferences.compact ? 'compact' : 'exact';
  }

  function render(moveFocus?: { instrument: Instrument; offset: number }): void {
    const sections = draft.sections.map(({name, symbols}) => {
      const section = document.createElement('fieldset');
      const title = document.createElement('legend');
      title.textContent = name;
      section.append(title);
      for (const [rowIndex, instrument] of symbols.entries()) {
        const [feed, symbol] = instrumentParts(instrument);
        const row = document.createElement('div');
        row.className = 'watchlist-edit-row';
        row.dataset.symbol = symbol;
        row.dataset.instrument = instrument;
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = draft.visible.includes(instrument);
        input.addEventListener('change', () => {
          draft.visible = input.checked ? [...draft.visible, instrument] : draft.visible.filter(value => value !== instrument);
        });
        label.append(input, `${symbol} · ${instrumentLabel(symbol)} · ${SOURCE_LABELS[feed]}`);
        row.append(label);
        for (const offset of [-1, 1]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.offset = String(offset);
          button.textContent = offset < 0 ? '↑' : '↓';
          button.setAttribute('aria-label', uiPhrase`Переместить ${symbol} · ${SOURCE_LABELS[feed]} ${offset < 0 ? uiText('выше') : uiText('ниже')}`);
          const target = rowIndex + offset;
          button.disabled = target < 0 || target >= symbols.length;
          button.addEventListener('click', () => {
            [symbols[rowIndex], symbols[target]] = [symbols[target], symbols[rowIndex]];
            render({ instrument, offset });
          });
          row.append(button);
        }
        section.append(row);
      }
      return section;
    });
    editor.replaceChildren(...sections);
    if (moveFocus) {
      const row = editor.querySelector(`[data-instrument="${moveFocus.instrument}"]`);
      const control = row?.querySelector<HTMLElement>(`[data-offset="${moveFocus.offset}"]:not(:disabled)`) ?? row?.querySelector('input');
      control?.focus({ preventScroll: true });
    }
  }

  edit.addEventListener('click', () => {
    draft = structuredClone(saved);
    showDisplay(display);
    render();
    openDialog(dialog);
    if (!touchWeb()) editor.querySelector('input')?.focus();
  });
  dialog.querySelector('#watchlist-reset')!.addEventListener('click', () => {
    draft = readList([], null);
    showDisplay(defaultDisplay);
    render();
  });
  dialog.querySelector('header button')!.addEventListener('click', () => dialog.close());
  dialog.querySelector('#watchlist-cancel')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => edit.focus());
  dialog.querySelector('form')!.addEventListener('submit', event => {
    event.preventDefault();
    display = {columns: quoteColumns.filter(column => columns.some(input => input.value === column && input.checked)), compact: format.value === 'compact'};
    preferences.setItem(displayKey,JSON.stringify(display));
    applyDisplay();
    commit(draft);
    dialog.close();
  });
  return () => display;
}
