import { SOURCE_LABELS, marketLabel } from './localized-market.mts';
import { phrase as uiPhrase, translate as uiText } from './i18n.ts';
import { preferences } from './preferences.ts';
import { isInterval, SOURCES, instrumentParts, isKnownSymbol, isSpotSource, isSpotSymbol,
  type Instrument, type Interval, type Source, type SymbolName } from './model.ts';
import { DEFAULT_BAR_SPACE, intervalLabel, isChartType, type ChartType } from './chart-controls.mts';
import { normalizeIndicators, type Indicator } from './indicators.mts';

import { readArrangement, type Arrangement } from './layouts.ts';

export type PanelView = {
  symbol: SymbolName; interval: Interval; source: Source; type: ChartType; indicators: Indicator[]; zoom: number;
};
type View = PanelView & { layout?: Arrangement<PanelView> };
type Tab = { id: string; view: View };
export type TabLayout = { tabs: Tab[]; active: string };
const storageKey = 'workspace-chart-tabs';

function parsePanel(input: unknown, fallbackType: ChartType): PanelView | undefined {
  const view = input as PanelView;
  if (!view || !SOURCES.includes(view.source) || !(isSpotSource(view.source) ? isSpotSymbol(view.symbol) : isKnownSymbol(view.symbol))
      || !isInterval(view.interval)) return;
  return { symbol:view.symbol, interval:view.interval, source:view.source,
    type:isChartType(view.type) ? view.type : fallbackType, indicators:normalizeIndicators(view.indicators),
    zoom:Number.isFinite(view.zoom) && view.zoom > 0 ? view.zoom : DEFAULT_BAR_SPACE };
}

export function normalizeTabLayout(raw: unknown, fallbackType: ChartType): TabLayout | undefined {
  if (!raw || typeof raw !== 'object' || !('tabs' in raw) || !Array.isArray(raw.tabs)) return;
  const tabs: Tab[] = [];
  const ids = new Set<string>();
  for (const tab of raw.tabs) {
    const view: View | undefined = parsePanel(tab?.view, fallbackType);
    if (!view || typeof tab.id !== 'string' || !/^[\w-]{1,64}$/.test(tab.id) || ids.has(tab.id)) continue;
    const layout = readArrangement(tab.view.layout, item=>parsePanel(item, fallbackType));
    if (layout) view.layout = layout;
    ids.add(tab.id);
    tabs.push({ id:tab.id, view });
  }
  if (tabs.length) return { tabs, active: 'active' in raw && typeof raw.active === 'string' && ids.has(raw.active) ? raw.active : tabs[0].id };
}

function readTabs(fallback: View): TabLayout {
  try {
    const saved = normalizeTabLayout(JSON.parse(preferences.getItem(storageKey) ?? 'null'), fallback.type);
    if (saved) return saved;
  } catch { /* Seed an unreadable workspace from the last chart. */ }
  const first = { id: crypto.randomUUID(), view: fallback };
  return { tabs: [first], active: first.id };
}

export function mountChartTabs(read: () => View, apply: (view: View) => void,
  pick: (select: (instrument: Instrument) => void) => void, onClose: (tab: string) => void,
  rememberViewport: () => void) {
  const list = document.getElementById('chart-tabs')!;
  const panel = document.getElementById('chart-panel')!;
  const create = document.getElementById('new-chart-tab')!;
  const state = readTabs(read());
  const active = () => state.tabs.find(tab => tab.id === state.active)!;
  const persist = () => preferences.setItem(storageKey, JSON.stringify(state));
  const selectedButton = () => list.querySelector<HTMLButtonElement>('[aria-selected=true]')!;
  let restoring = false;
  let currentPrice = '';
  let currentChange = '';

  function displayQuote(): void {
    const button = selectedButton();
    button.querySelector('.tab-price')!.textContent = currentPrice;
    const change = button.querySelector<HTMLElement>('.tab-change')!;
    change.textContent = currentChange;
    change.dataset.direction = currentChange.startsWith('-') ? 'down' : 'up';
    if (currentPrice) button.setAttribute('aria-description', uiPhrase`Цена ${currentPrice}${currentChange ? uiPhrase` · Изменение ${currentChange}` : ''}`);
    else button.removeAttribute('aria-description');
  }

  function render(): void {
    const groups = state.tabs.map(tab => {
      const current = tab.id === state.active;
      const group = document.createElement('div');
      group.className = current ? 'chart-tab selected' : 'chart-tab';
      group.setAttribute('role', 'presentation');
      const button = document.createElement('button');
      button.id = 'chart-tab-' + tab.id;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(current));
      button.setAttribute('aria-controls', panel.id);
      button.tabIndex = current ? 0 : -1;
      button.title = [tab.view.symbol, SOURCE_LABELS[tab.view.source], intervalLabel(tab.view.interval)].join(' · ');
      button.dataset.instrument = `${tab.view.source}:${tab.view.symbol}`;
      button.setAttribute('aria-label',button.title);
      const symbol = document.createElement('strong');
      symbol.textContent = tab.view.symbol;
      const market = document.createElement('span');
      market.className = 'tab-market';
      market.textContent = marketLabel(tab.view.source);
      const price = document.createElement('span');
      price.className = 'tab-price';
      const change = document.createElement('span');
      change.className = 'tab-change';
      button.append(symbol, market, price, change);
      button.onclick = () => select(tab);
      button.draggable = true;
      button.ondragstart = event => {
        event.dataTransfer!.setData('application/x-analogue-tab', tab.id);
        event.dataTransfer!.effectAllowed = 'move';
      };
      group.ondragover = event => {
        if (event.dataTransfer?.types.includes('application/x-analogue-tab')) {
          event.preventDefault();
          group.dataset.drop = event.clientX < group.getBoundingClientRect().left + group.offsetWidth / 2 ? 'before' : 'after';
        }
      };
      group.ondragleave = () => { delete group.dataset.drop; };
      group.ondrop = event => {
        event.preventDefault();
        const moving = state.tabs.find(item => item.id === event.dataTransfer?.getData('application/x-analogue-tab'));
        const after = group.dataset.drop === 'after';
        delete group.dataset.drop;
        if (!moving || moving === tab) return;
        state.tabs.splice(state.tabs.indexOf(moving),1);
        state.tabs.splice(state.tabs.indexOf(tab) + Number(after),0,moving);
        persist(); render();
      };
      group.append(button);
      if (state.tabs.length > 1) {
        const close = document.createElement('button');
        close.className = 'tab-close';
        close.setAttribute('aria-label', uiText('Закрыть вкладку ') + button.title);
        close.title = uiText('Закрыть вкладку');
        close.textContent = '×';
        close.onclick = () => remove(tab);
        group.append(close);
      }
      if (current) panel.setAttribute('aria-labelledby', button.id);
      return group;
    });
    list.replaceChildren(...groups);
    displayQuote();
    selectedButton().scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function sync(): void {
    if (restoring) return;
    const tab = active();
    const old = tab.view;
    tab.view = read();
    if (old.symbol !== tab.view.symbol || old.interval !== tab.view.interval || old.source !== tab.view.source) render();
    persist();
  }

  function activate(tab: Tab, focus = true): void {
    state.active = tab.id;
    currentPrice = '';
    currentChange = '';
    restoring = true;
    try {
      render();
      apply(tab.view);
    } finally { restoring = false; }
    persist();
    if (focus) selectedButton().focus({ preventScroll: true });
  }

  function select(tab: Tab): void {
    if (tab.id === state.active) return;
    rememberViewport();
    sync();
    activate(tab);
  }

  function remove(tab: Tab): void {
    if (state.tabs.length < 2) return;
    sync();
    const index = state.tabs.indexOf(tab);
    state.tabs.splice(index, 1);
    onClose(tab.id);
    if (tab.id === state.active) activate(state.tabs[Math.min(index, state.tabs.length - 1)]);
    else {
      // Leave the active feed and its quote running when closing a background chart.
      render();
      selectedButton().focus();
      persist();
    }
  }

  function open(): void {
    pick(instrument => {
      const [source,symbol] = instrumentParts(instrument);
      rememberViewport();
      sync();
      const { layout, ...previous } = read();
      const tab = { id: crypto.randomUUID(), view: { ...previous, symbol, source } };
      state.tabs.push(tab);
      activate(tab);
    });
  }
  create.addEventListener('click', open);
  document.addEventListener('keydown', event => {
    if (list.closest('[hidden]') || !list.getClientRects().length) return;
    if (event.isComposing || event.altKey || document.querySelector('dialog[open]') || create.closest('[inert]')) return;
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const openKey = event.code === 'KeyT' || key === 't';
    const closeKey = event.code === 'KeyW' || key === 'w';
    const onTab = event.target instanceof Element && event.target.closest('#chart-tabs [role=tab]');
    let action: (() => void) | undefined;
    if (modifier && !event.shiftKey && openKey) action = open;
    else if (modifier && !event.shiftKey && closeKey) action = () => remove(active());
    else if ((modifier && key === 'tab') || (onTab && !modifier && ['arrowright', 'arrowleft', 'home', 'end'].includes(key))) {
      const count = state.tabs.length;
      const step = event.shiftKey || key === 'arrowleft' ? -1 : 1;
      const index = key === 'home' ? 0 : key === 'end' ? count - 1 : (state.tabs.indexOf(active()) + step + count) % count;
      action = () => select(state.tabs[index]);
    }
    if (!action) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    action();
  }, true);
  if (!document.documentElement.hasAttribute('data-web')) window.addEventListener('beforeunload', () => {
    if (!document.documentElement.hasAttribute('data-sync-reload')) sync();
  });
  return {
    start: (first?:Instrument) => {
      if(first){
        const [source,symbol]=instrumentParts(first);
        const view=active().view;
        Object.assign(view,{source,symbol});
      }
      activate(active(), false);
    },
    sync,
    snapshot(): TabLayout {
      sync();
      return structuredClone(state);
    },
    restore(layout: TabLayout): void {
      const activeIndex = layout.tabs.findIndex(tab => tab.id === layout.active);
      for (const tab of state.tabs) onClose(tab.id);
      state.tabs = layout.tabs.map(tab => ({ id: crypto.randomUUID(), view: structuredClone(tab.view) }));
      activate(state.tabs[Math.max(activeIndex, 0)]);
    },
    id: () => state.active,
    quote(price: string, change: string) {
      currentPrice = price;
      currentChange = change;
      displayQuote();
    }
  };
}
