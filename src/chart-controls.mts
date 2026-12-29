import { openDialog, touchWeb } from './input-focus.mts';
import { SOURCE_LABELS } from './localized-market.mts';
import { translate as uiText } from './i18n.ts';
import { preferences } from './preferences.ts';
import { interactionBlocked, mountChartWheel } from './chart-wheel.mts';
import type { Chart } from 'klinecharts';
import { DETAILS, isSpotSource, instrumentParts, type Instrument, type Interval, type SymbolName } from './model.ts';
import { mountIntervalPicker } from './interval-picker.mts';
export { intervalLabel } from './timeframes.ts';
const instrumentNames: Record<SymbolName, string> = {
  BTCUSDT: 'Биткоин', ETHUSDT: 'Эфириум', SOLUSDT: 'Solana', SPYUSDT: 'ETF на S&P 500', CLUSDT: 'Нефть WTI'
};
export const instrumentLabel = (symbol: SymbolName) => uiText(instrumentNames[symbol] ?? DETAILS[symbol]?.name ?? symbol.replace(/USDT$/, ''));
export const DEFAULT_BAR_SPACE = 8;

type Choice = { label: string; detail: string; aliases: readonly string[]; select: () => void; instrument?: Instrument };
type MarketFilter = 'all' | 'spot' | 'future' | 'local';
const recentMarketsKey = 'recent-chart-markets';
const recentMarketLimit = 8;
const chartTypes = ['candlestick', 'ohlc', 'line', 'area'] as const;
export type ChartType = typeof chartTypes[number];

export function setSeriesStyle(chart:Chart, type:ChartType) {
  const candleType = type === 'candlestick' ? 'candle_solid' : type === 'ohlc' ? 'ohlc' : 'area';
  chart.setStyles({ candle: { type: candleType, area: {
    value: 'close', smooth: false, lineColor: '#79c9ab',
    backgroundColor: type === 'area'
      ? [{ offset: 0, color: '#79c9ab55' }, { offset: 1, color: '#79c9ab00' }]
      : 'transparent'
  } } });
}
const chartTypeKey = 'chart-type';
export const isChartType = (value: unknown): value is ChartType => chartTypes.some(type => type === value);

export function mountChartControls(
  chart: Chart, canNavigate: () => boolean, onSymbol: (instrument: Instrument) => void, onInterval: (interval: Interval) => void,
  markets: () => Instrument[], loadMarkets: (updated: () => void) => Promise<void>, currentMarket: () => Instrument,
  returnToLatest = () => chart.scrollToRealTime(),
  changeView: (action:()=>void)=>void = action=>action()
) {
  const chartBody = document.getElementById('chart')!;
  const navigation = document.getElementById('chart-navigation')!;
  const chartType = document.getElementById('chart-type') as HTMLSelectElement;
  const symbolButton = document.getElementById('symbol-picker-button')!;
  const dialog = document.querySelector<HTMLDialogElement>('#quick-picker')!;
  const heading = dialog.querySelector('h2')!;
  const input = dialog.querySelector('input')!;
  const options = dialog.querySelector<HTMLElement>('.picker-options')!;
  const filters = document.getElementById('picker-market-filters')!;
  const exchange = document.getElementById('picker-exchange') as HTMLSelectElement;
  const marketButtons = [...filters.querySelectorAll<HTMLButtonElement>('[data-market-filter]')];
  let choices: Choice[] = [];
  let visible: Choice[] = [];
  let active = 0;
  let returnFocus: HTMLElement | null = null;
  let filter: MarketFilter = 'all';
  let revision = 0;
  let scopedTicker: SymbolName | undefined;
  let recentFirst = false;
  let recentMarkets: string[] = [];
  try {
    const stored: unknown = JSON.parse(preferences.getItem(recentMarketsKey) ?? '[]');
    if (Array.isArray(stored)) recentMarkets = [...new Set(stored.filter(item => typeof item === 'string'))].slice(0, recentMarketLimit);
  } catch { /* Start with an empty list if stored recents cannot be read. */ }

  function rememberMarket(instrument: Instrument): void {
    if (recentMarkets[0] === instrument) return;
    recentMarkets = [instrument, ...recentMarkets.filter(item => item !== instrument)].slice(0, recentMarketLimit);
    preferences.setItem(recentMarketsKey, JSON.stringify(recentMarkets));
  }

  function setChartType(type: ChartType): void {
    chartType.value = type;
    setSeriesStyle(chart,type);
  }
  const savedChartType = preferences.getItem(chartTypeKey);
  setChartType(isChartType(savedChartType) ? savedChartType : 'candlestick');
  function applyChartType(type: ChartType): void {
    setChartType(type);
    preferences.setItem(chartTypeKey, type);
  }
  chartType.addEventListener('change', () => {
    const type = chartType.value;
    if (isChartType(type)) applyChartType(type);
  });

  function choose(choice?: Choice): void {
    if (!choice) return;
    dialog.close();
    choice.select();
  }

  function renderOptions(keepMarket?: Instrument): void {
    const query = input.value.trim().toLowerCase();
    const tokens = query.split(/\s+/).filter(Boolean);
    const matches = choices.flatMap(choice => {
      let ticker: SymbolName | undefined;
      if (choice.instrument) {
        const [feed, symbol] = instrumentParts(choice.instrument);
        if ((scopedTicker && symbol !== scopedTicker) || (exchange.value && feed !== exchange.value) ||
            (filter === 'spot' && !isSpotSource(feed)) || (filter === 'future' && feed !== 'binance') ||
            (filter === 'local' && feed !== 'demo' && feed !== 'import')) return [];
        ticker = symbol;
      }
      const terms = [choice.label, ...choice.aliases].map(value => value.toLowerCase());
      if (!tokens.every(token => terms.some(term => term.includes(token)))) return [];
      const exact = query !== '' && terms.includes(query);
      const rank = exact ? 0 : ticker?.toLowerCase().startsWith(query) ? 1 : 2;
      return [{ choice, rank, exact }];
    });
    if (!filters.hidden && query) matches.sort((a, b) => a.rank - b.rank);
    else if (!query && recentFirst) {
      const order = new Map(recentMarkets.map((instrument, index) => [instrument, index]));
      const ticker = instrumentParts(currentMarket())[1];
      const rank = ({ instrument }: Choice) => {
        if (!instrument) return recentMarketLimit + 1;
        return order.get(instrument) ?? (instrument.endsWith(`:${ticker}`) ? recentMarketLimit : recentMarketLimit + 1);
      };
      matches.sort((a, b) => rank(a.choice) - rank(b.choice));
    }
    visible = matches.map(({ choice }) => choice);
    const exact = matches.findIndex(match => match.exact);
    const preserved = keepMarket ? visible.findIndex(choice => choice.instrument === keepMarket) : -1;
    active = Math.max(0,preserved < 0 ? exact : preserved);
    if (visible.length > 150) visible = active < 150 ? visible.slice(0,150) : [...visible.slice(0,149),visible[active]];
    active = Math.min(active, Math.max(0,visible.length-1));
    const scrollTop = keepMarket ? options.scrollTop : 0;
    options.replaceChildren();
    for (const [index, choice] of visible.entries()) {
      const row = document.createElement('button');
      row.type = 'button';
      row.id = `picker-option-${index}`;
      row.tabIndex = -1;
      if (choice.instrument) row.dataset.instrument = choice.instrument;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === active));
      const label = document.createElement('strong');
      label.textContent = choice.label;
      const detail = document.createElement('span');
      detail.textContent = choice.detail;
      row.append(label, detail);
      row.addEventListener('click', () => choose(choice));
      options.append(row);
    }
    options.scrollTop = scrollTop;
    if (visible.length) input.setAttribute('aria-activedescendant', `picker-option-${active}`);
    else {
      input.removeAttribute('aria-activedescendant');
      const empty = document.createElement('p');
      empty.textContent = uiText('Ничего не найдено');
      options.append(empty);
    }
  }

  function show(title: string, entries: Choice[], initial = '', market = false, current?: Instrument): void {
    if (dialog.open) return;
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    heading.textContent = title;
    input.placeholder = uiText('Найти инструмент');
    filters.hidden = !market;
    filter = 'all';
    exchange.value = '';
    marketButtons.forEach(button => button.setAttribute('aria-pressed',String(button.dataset.marketFilter === filter)));
    choices = entries;
    input.value = initial;
    renderOptions(current);
    openDialog(dialog);
    if (!touchWeb()) input.focus();
    input.setSelectionRange(current ? 0 : initial.length, initial.length);
  }

  const intervals = mountIntervalPicker(onInterval);

  function showSymbols(initial: string, select = onSymbol, title = uiText('Поиск инструментов'), current?: Instrument): void {
    if (dialog.open) return;
    scopedTicker = current ? instrumentParts(current)[1] : undefined;
    recentFirst = initial === '';
    const entries = () => markets().map((instrument): Choice => {
      const [source,ticker] = instrumentParts(instrument);
      const name = instrumentLabel(ticker);
      const kind = source === 'binance' ? uiText('Бессрочный фьючерс') : isSpotSource(source) ? uiText('Спот') : uiText('Локальные данные');
      const base = ticker.slice(0, -4);
      return { instrument, label:source === 'binance' ? ticker+'.P' : ticker,
        detail:`${SOURCE_LABELS[source]} · ${kind} · ${name}`,
        aliases:[ticker,base,`${base}/USDT`,`${base}-USDT`,name,instrumentNames[ticker] ?? '',DETAILS[ticker]?.name ?? '',SOURCE_LABELS[source],kind],
        select:() => select(instrument) };
    });
    const requested = ++revision;
    show(title,entries(),initial,true,current);
    void loadMarkets(() => {
      if (dialog.open && !filters.hidden && requested === revision) {
        const focused = visible[active]?.instrument;
        choices = entries();
        renderOptions(focused);
      }
    }).catch(() => undefined);
  }

  for (const button of marketButtons) button.addEventListener('click',() => {
    filter = button.dataset.marketFilter as MarketFilter;
    marketButtons.forEach(item => item.setAttribute('aria-pressed',String(item === button)));
    renderOptions();
    if (!touchWeb()) input.focus();
  });
  exchange.addEventListener('change',() => { renderOptions(); if (!touchWeb()) input.focus(); });
  symbolButton.addEventListener('click', () => {
    const instrument = currentMarket();
    showSymbols(instrumentParts(instrument)[1], onSymbol, uiText('Поиск инструментов'), instrument);
  });
  dialog.querySelector('.picker-close')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (returnFocus?.isConnected) returnFocus.focus();
  });
  dialog.querySelector('form')!.addEventListener('submit', event => { event.preventDefault(); choose(visible[active]); });
  input.addEventListener('input', () => { scopedTicker = undefined; renderOptions(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(visible[active]);
      return;
    }
    if (!visible.length || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    event.preventDefault();
    options.children[active]?.setAttribute('aria-selected', 'false');
    active = (active + (event.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length;
    options.children[active]?.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', `picker-option-${active}`);
    options.children[active]?.scrollIntoView({ block: 'nearest' });
  });

  const navigationActions: Record<string, () => void> = {
    'zoom-in': () => chart.zoomAtCoordinate(1.25, center()),
    'zoom-out': () => chart.zoomAtCoordinate(0.8, center()),
    'pan-left': () => chart.scrollByDistance(chart.getBarSpace().bar * 12),
    'pan-right': () => chart.scrollByDistance(-chart.getBarSpace().bar * 12),
    reset: () => {
      chart.overrideYAxis({ paneId: 'candle_pane' });
      chart.overrideYAxis({ paneId: 'volume' });
      chart.setBarSpace(DEFAULT_BAR_SPACE);
      returnToLatest();
    }
  };
  function center() {
    const width = chart.getSize('candle_pane', 'main')?.width ?? chartBody.clientWidth;
    return { x: width / 2, y: 0 };
  }
  navigation.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-chart-action]');
    if (button && canNavigate()) changeView(() => navigationActions[button.dataset.chartAction!]?.());
  });
  mountChartWheel(chart, chartBody, canNavigate);
  document.addEventListener('keydown', event => {
    if (event.isComposing || interactionBlocked(event)) return;
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey;
    if (plain && (event.key === ',' || /^\d$/.test(event.key))) {
      event.preventDefault();
      intervals.open(event.key === ',' ? '' : event.key);
      return;
    }
    if (plain && /^[a-zа-яё]$/i.test(event.key)) {
      event.preventDefault();
      showSymbols(event.key);
      return;
    }
    if (!canNavigate() || event.shiftKey) return;
    const actions: Record<string, string> = { ArrowUp: 'zoom-in', ArrowDown: 'zoom-out', ArrowLeft: 'pan-left', ArrowRight: 'pan-right' };
    const action = event.altKey && !event.ctrlKey && (event.code === 'KeyR' || event.key.toLowerCase() === 'r') ? 'reset'
      : event.ctrlKey && !event.altKey ? actions[event.key] : undefined;
    if (action && !event.metaKey) {
      event.preventDefault();
      changeView(navigationActions[action]);
    }
  });
  return {
    type: () => chartType.value as ChartType,
    setChartType, applyChartType, rememberMarket, updateInterval:intervals.update,
    resetView: () => { if (canNavigate()) changeView(navigationActions.reset); },
    chooseForNewTab: (select: (instrument: Instrument) => void) => showSymbols('', select, uiText('Новая вкладка графика'))
  };
}
