import { instrumentLabel } from './chart-controls.mts';
import { SOURCE_LABELS, instrumentParts, isKnownSymbol, type Instrument } from './model.ts';
import { mountWatchlistMenu } from './watchlist-menu.mts';

type WatchlistPreferences = { order: Instrument[][]; visible: Instrument[] };
const key = 'watchlist-membership';
const displayKey = 'watchlist-display';
const quoteColumns = ['price','change','percent'] as const;
type QuoteColumn = typeof quoteColumns[number];
type DisplayPreferences = { columns: readonly QuoteColumn[]; compact: boolean };
const defaultDisplay: DisplayPreferences = {columns: quoteColumns, compact: true};

function readDisplay(): DisplayPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(displayKey) ?? 'null');
    if (Array.isArray(saved?.columns) && typeof saved.compact === 'boolean') {
      return {columns: quoteColumns.filter(column => saved.columns.includes(column)), compact: saved.compact};
    }
  } catch { /* Use the default columns and format. */ }
  return defaultDisplay;
}

export function isWatchInstrument(value: unknown): value is Instrument {
  if (typeof value !== 'string') return false;
  try { instrumentParts(value as Instrument); return true; }
  catch { return false; }
}

function restoreInstrument(value: unknown): Instrument | undefined {
  if (isKnownSymbol(value)) return `binance:${value}`;
  if (isWatchInstrument(value)) return value;
}

function knownIn(saved: unknown, instruments: readonly Instrument[]): Instrument[] {
  if (!Array.isArray(saved)) return [];
  return [...new Set(saved.map(restoreInstrument).filter((item): item is Instrument => item !== undefined && instruments.includes(item)))];
}

export function normalizeWatchlist(groups: readonly (readonly Instrument[])[], raw: unknown): WatchlistPreferences {
  const saved = raw && typeof raw === 'object' ? raw as { order?: unknown; visible?: unknown } : undefined;
  const order = Array.isArray(saved?.order) ? saved.order : [];
  const symbols = groups.flat();
  return {
    order: groups.map((group, index) => [...new Set([...knownIn(order[index], group), ...group])]),
    visible: Array.isArray(saved?.visible) ? knownIn(saved.visible, symbols) : symbols
  };
}

export type Section = { id: string; name: string; symbols: Instrument[]; collapsed?: true };
export type ListState = { sections: Section[]; visible: Instrument[] };
export type WatchCatalog = { searchCatalog: () => Promise<readonly Instrument[]>; rowFor: (instrument: Instrument) => HTMLButtonElement };
type DropPosition = { section: string; anchor?: Instrument; after?: boolean };

export function moveWatchlistSymbol(state: ListState, symbol: Instrument, drop: DropPosition,
  displayed?: ReadonlyMap<string, readonly Instrument[]>): ListState {
  const visible = new Set(state.visible);
  const origin = state.sections.find(section => section.symbols.includes(symbol));
  const destination = state.sections.find(section => section.id === drop.section);
  if (!origin || !destination || !visible.has(symbol) || drop.anchor === symbol ||
      (drop.anchor && (!visible.has(drop.anchor) || !destination.symbols.includes(drop.anchor)))) return state;

  const sections = state.sections.map(section => {
    // A manual drop leaves sort mode. Preserve the displayed order while retaining hidden rows.
    const shown = displayed?.get(section.id);
    const visibleInSection = new Set(section.symbols.filter(item => visible.has(item)));
    const sorted = shown && shown.length === visibleInSection.size && new Set(shown).size === shown.length &&
      shown.every(item => visibleInSection.has(item)) ? shown : undefined;
    let index = 0;
    const symbols = section.symbols.map(item => sorted && visible.has(item) ? sorted[index++] : item).filter(item => item !== symbol);
    if (section === destination) {
      const at = drop.anchor ? symbols.indexOf(drop.anchor) + Number(Boolean(drop.after)) : symbols.length;
      symbols.splice(at, 0, symbol);
    }
    return { ...section, symbols };
  });
  const changed = sections.some((section, index) => {
    const previous = state.sections[index].symbols;
    return section.symbols.length !== previous.length || section.symbols.some((item, position) => item !== previous[position]);
  });
  return changed ? { ...state, sections } : state;
}

export function readList(defaults: Section[], raw: unknown): ListState {
  if (raw && typeof raw === 'object' && 'sections' in raw && Array.isArray(raw.sections)) {
    const seen = new Set<Instrument>();
    const ids = new Set<string>();
    const sections: Section[] = [];
    for (const item of raw.sections) {
      if (!item || typeof item.id !== 'string' || ids.has(item.id) || typeof item.name !== 'string' || !item.name.trim() || !Array.isArray(item.symbols)) continue;
      ids.add(item.id);
      const symbols: Instrument[] = [];
      for (const value of item.symbols) {
        const instrument = restoreInstrument(value);
        if (!instrument || seen.has(instrument)) continue;
        seen.add(instrument); symbols.push(instrument);
      }
      const section: Section = { id: item.id, name: item.name.trim().slice(0, 80), symbols };
      if (item.collapsed === true) section.collapsed = true;
      sections.push(section);
    }
    return { sections, visible: 'visible' in raw && Array.isArray(raw.visible) ? knownIn(raw.visible, [...seen]) : [...seen] };
  }
  const previous = normalizeWatchlist(defaults.map(group => group.symbols), raw);
  return { sections: defaults.map((group,i) => ({ ...group, symbols: previous.order[i] })), visible: previous.visible };
}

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
  try { raw = JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { /* Use the default symbols. */ }
  let saved = readList(defaults, raw);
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
        localStorage.setItem(key, JSON.stringify(saved));
      });
      const heading = document.createElement('summary');
      heading.textContent = section.name;
      heading.title = 'Меню раздела: правая кнопка мыши или Shift+F10';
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
    localStorage.setItem(key, JSON.stringify(next));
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
  dialog.innerHTML = `<form id="watchlist-form">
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
    </form>`;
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
          button.setAttribute('aria-label', `Переместить ${symbol} · ${SOURCE_LABELS[feed]} ${offset < 0 ? 'выше' : 'ниже'}`);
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
    dialog.showModal();
    editor.querySelector('input')?.focus();
  });
  dialog.querySelector('#watchlist-reset')!.addEventListener('click', () => {
    draft = readList(defaults, null);
    showDisplay(defaultDisplay);
    render();
  });
  dialog.querySelector('header button')!.addEventListener('click', () => dialog.close());
  dialog.querySelector('#watchlist-cancel')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => edit.focus());
  dialog.querySelector('form')!.addEventListener('submit', event => {
    event.preventDefault();
    display = {columns: quoteColumns.filter(column => columns.some(input => input.value === column && input.checked)), compact: format.value === 'compact'};
    localStorage.setItem(displayKey,JSON.stringify(display));
    applyDisplay();
    commit(draft);
    dialog.close();
  });
  return () => display;
}
