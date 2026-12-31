import './pixel-grid.mts';
import {tabTitle} from './tab-title.ts';
import {firestoreSync} from './firestore-sync.mts';
import { preferences, usePreferences } from './preferences.ts';
import {chartRequests,spotPolling} from './chart-requests.ts';
import {candleIndexAtOrAfter} from './drawing-magnet.mts';
import { init, registerIndicator, registerLocale, utils, type AxisRange, type Crosshair, type KLineData, type Period, type YAxis } from 'klinecharts';
import { chartAxisDate, crosshairDate } from './chart-date-format.mts';
import { captureIndicatorRanges, restoreIndicatorRanges } from './chart-wheel.mts';
import { alignLastPrice, candleCountdown, setPriceBadge } from './last-price.mts';
import { displayedMarketError as marketError } from './market-errors.ts';
import { instrumentBadge } from './chart-icons.mts';
import { CHART_FONT, mountAppearance } from './appearance.mts';
import { mountDrawingWorkspace } from './workspace-tools.mts';
import { mountSidebar } from './sidebar.mts';
import { mountFavoriteToolbar } from './favorites-toolbar.mts';
import { mountCompactHeader } from './compact-header.mts';
import { mountChartShortcuts } from './chart-shortcuts.mts';
import { mountSnapshot } from './chart-snapshot.mts';
import { DEFAULT_BAR_SPACE, intervalLabel, instrumentLabel, mountChartControls } from './chart-controls.mts';
import { mountChartMenu } from './chart-menu.mts';
import { mountAlerts } from './alerts-ui.mts';
import { mountPaperOrders } from './paper-orders.mts';
import { mountIndicators } from './indicators.mts';
import { mountChartTabs } from './chart-tabs.mts';
import type { PanelView } from './chart-tabs.mts';
import type { Viewport } from './chart-panel.mts';
import { decodeViews, encodeViews, webViewKey } from './web-viewport.ts';
import { mountSplitScreen } from './split-screen.mts';
import { mountNamedWorkspaces } from './named-workspaces.mts';
import { createNavigationHistory } from './chart-history.mts';
import { isWatchInstrument, mountWatchlist } from './watchlists.mts';
import { mountDialogDragging } from './dialog-drag.mts';
import { mountDrawingPalette } from './drawing-palette.mts';
import {
  DETAILS, shiftBucket, SUPPORTED_INTERVALS, PRIMARY_SPOT_SYMBOLS, SOURCES, SPOT_SOURCES, SYMBOLS, bucketStart, dailyCandleQuote, dailySessionStart,
  instrumentParts, isContractInfo, isKnownSymbol, isSpotMarket, isSpotSource, isSpotSymbol, registerContracts, registerSpotMarkets,
  spotMarketInfo, type ContractInfo, type Instrument, type Interval, type Page, type Quote, type Series,
  type Source, type SpotMarket, type SpotSource, type SymbolName
} from './model.ts';

import type { ChartPlatform } from './platform.ts';
import { bindLocalData } from './local-data.ts';
import { mountAccountSync } from './sync-ui.mts';
import { appLanguage, appLocale, translateMarkup, translate as uiText, phrase as uiPhrase } from './i18n.ts';
import { mountLanguageMenu } from './language-menu.mts';
import { SOURCE_LABELS, marketLabel } from './localized-market.mts';

export function startChart(platform: ChartPlatform, headerLayout?: (compact: () => void) => void, loginMarket?: Instrument) {
  usePreferences(platform.preferences);
  document.documentElement.lang = appLanguage;
  translateMarkup(document.body);

const get = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const importButton = get<HTMLButtonElement>('import');
const historyButton = get<HTMLButtonElement>('backfill');
const progress = get('backfill-progress');
const emptyChart = get('empty-chart');
const status = get('status');
const ohlc = get('ohlc');
const api = platform.market;
const mainLoads=chartRequests(api,0);
const intervalLoads=chartRequests(api,17);
mountDialogDragging();
mountDrawingPalette();
performance.mark('analogue-renderer-start');

function preference<T extends string>(name: string, values: readonly T[], fallback: T): T {
  const saved = preferences.getItem(name) as T | null;
  return saved && values.includes(saved) ? saved : fallback;
}

const contractsKey = 'watchlist-contracts';
const spotSelectionsKey = 'spot-market-selections';
const spotSelections = new Map<Instrument,SpotMarket>();
const spotListings = new Map<SpotSource,SpotMarket[]>();
const addedContracts = new Map<SymbolName, ContractInfo>();
const catalog = new Map<SymbolName, ContractInfo>();
try {
  const saved: unknown = JSON.parse(preferences.getItem(contractsKey) ?? '[]');
  if (Array.isArray(saved)) {
    for (const item of saved.filter(isContractInfo)) {
      addedContracts.set(item.symbol, item);
    }
    registerContracts([...addedContracts.values()]);
  }
} catch { /* An unreadable catalog must not block the built-in charts. */ }
try {
  const saved: unknown = JSON.parse(preferences.getItem(spotSelectionsKey) ?? '[]');
  if (Array.isArray(saved)) {
    const records = saved.filter(isSpotMarket);
    registerSpotMarkets(records);
    for (const item of records) spotSelections.set(item.instrument,item);
  }
} catch { /* The public catalog can recover unreadable metadata. */ }

function persistContracts(): void {
  preferences.setItem(contractsKey, JSON.stringify([...addedContracts.values()]));
}

async function searchCatalog(): Promise<readonly SymbolName[]> {
  const available = await api.catalog();
  let refreshed = false;
  catalog.clear();
  for (const item of available) {
    catalog.set(item.symbol, item);
    if (addedContracts.has(item.symbol)) {
      addedContracts.set(item.symbol, item);
      refreshed = true;
    }
  }
  if (refreshed) {
    registerContracts([...addedContracts.values()]);
    persistContracts();
  }
  return [...new Set<SymbolName>([...SYMBOLS, ...addedContracts.keys(), ...catalog.keys()])];
}

let source = preference('source', SOURCES, 'demo');
const savedSymbol = preferences.getItem('symbol');
let symbol: SymbolName = (isSpotSource(source) ? isSpotSymbol(savedSymbol) : isKnownSymbol(savedSymbol))
  ? savedSymbol as SymbolName : 'BTCUSDT';
let interval = preference('interval', SUPPORTED_INTERVALS, '5m');
let unsubscribeLive: (() => void) | undefined;
let reconnectLive: (() => void) | undefined;
let liveId = 0;
let generation = 0;
let lastBar: KLineData | undefined;
let inspectedTime: number | undefined;
let haveBars = false;
let historyError: string | undefined;
let liveError = false;
let lastVerified: number | undefined;
let download: { cancelled: boolean } | undefined;
type IntervalWindow = { page: Page; anchor: number; zoom: number; priceRange?: AxisRange; latest?: KLineData[] };
let pendingInterval: { choice: Interval } | undefined;
let preparedInterval: IntervalWindow | 'latest' | undefined;
let holdingHistoricalView = false;
let unrestoredViewport: Viewport | undefined;
let movingSavedViewport = false;
let historyQuotes: KLineData[] | undefined;
const newerPageBars = 80;
const liveRightMargin = 75;
const periods = Object.fromEntries(SUPPORTED_INTERVALS.map(k => [k,{
  type:({m:'minute',h:'hour',d:'day',w:'week',M:'month'} as Record<string,Period['type']>)[k.slice(-1)],
  span:parseInt(k)
}])) as Record<Interval,Period>;
const date = new Intl.DateTimeFormat(appLocale, { dateStyle: 'medium', timeZone: 'UTC' });
let chartDate = date;
let time = new Intl.DateTimeFormat(appLocale, { timeStyle: 'short', timeZone: 'UTC' });
const priceFormat = (digits: number) => new Intl.NumberFormat(appLocale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
function instrumentPrecision(ticker: SymbolName, feed: Source = source): number {
  const contract = isSpotSource(feed) ? spotMarketInfo(`${feed}:${ticker}`) : addedContracts.get(ticker);
  if (!contract) return 2;
  const [coefficient, exponent = '0'] = contract.tickSize.toString().split('e');
  return Math.max(0, (coefficient.split('.')[1]?.length ?? 0) - Number(exponent));
}
let price = priceFormat(2);
let digits = 2;
const watchPrice = priceFormat(2);
const wholePrice = priceFormat(0);
const compact = new Intl.NumberFormat(appLocale, { notation: 'compact', maximumFractionDigits: 2 });
const watchCompact = new Intl.NumberFormat(appLocale, { notation: 'compact', maximumFractionDigits: 1, signDisplay:'exceptZero' });
const activeInstrument = (): Instrument => `${source}:${symbol}`;
const remoteSource = (feed: Source) => feed === 'binance' || isSpotSource(feed);
const spotSymbols = (feed: SpotSource) => new Set(spotListings.get(feed)?.map(item=>instrumentParts(item.instrument)[1]) ?? [
  ...PRIMARY_SPOT_SYMBOLS,
  ...[...spotSelections.values()].filter(item=>item.instrument.startsWith(feed+':')).map(item=>instrumentParts(item.instrument)[1])
]);
function keepMarketMetadata(instrument: Instrument): void {
  const [feed,ticker] = instrumentParts(instrument);
  const spot = spotMarketInfo(instrument);
  const contract = catalog.get(ticker);
  if (spot && spotSelections.get(instrument) !== spot) {
    spotSelections.set(instrument,spot);
    preferences.setItem(spotSelectionsKey,JSON.stringify([...spotSelections.values()]));
  } else if (feed === 'binance' && contract && !addedContracts.has(ticker)) {
    addedContracts.set(ticker,contract);
    persistContracts();
  }
}

function message(text: string, state = 'local'): void {
  status.dataset.state = state;
  status.querySelector('span')!.textContent = text;
}


function report(text: string): void {
  message(marketError(text), 'error');
}

function doAction(action: Promise<unknown>): void {
  void action.catch(error => report((error as Error).message));
}

function showEmpty(text?: string): void {
  emptyChart.hidden = !text;
  emptyChart.textContent = text ?? '';
}

registerLocale('ru-RU', { time: 'Время', open: 'Открытие', high: 'Максимум', low: 'Минимум', close: 'Закрытие',
  volume: 'Объём', change: 'Изменение', turnover: 'Оборот', second: 'с', minute: 'м', hour: 'ч', day: 'д', week: 'нед', month: 'мес', year: 'г' });
const crosshairBadge = { backgroundColor: '#000000', color: '#ffffff', family: CHART_FONT,
  size: 12, paddingTop: 3, paddingBottom: 3, paddingLeft: 5, paddingRight: 5, borderRadius: 2 };
const chart = init('chart', {
  locale: appLocale,
  thousandsSeparator: { sign: appLanguage==='ru' ? ' ' : ',', format: value => appLanguage==='ru' ? String(value)
    .replace(/^(-?)(\d+)/, (_, sign, whole) => sign + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' '))
    .replace(/(\d)\.(?=\d)/, '$1,') : String(value).replace(/^(-?)(\d+)/,(_,sign,whole)=>sign+whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')) },
  formatter: { formatBigNumber: value => compact.format(Number(value)),
    formatDate: ({ dateTimeFormat, timestamp, template, type }) => {
      const timeZone = dateTimeFormat.resolvedOptions().timeZone;
      if (type === 'crosshair') return crosshairDate(timestamp, timeZone, template.includes('HH'),appLocale);
      const tick = type === 'xAxis' ? chartAxisDate(timestamp, timeZone, template,appLocale) : undefined;
      return tick ?? utils.formatDate(dateTimeFormat, timestamp, template);
    },
    formatExtendText: ({ data }) => remoteSource(source) && !liveError
      ? candleCountdown(data.timestamp, shiftBucket(data.timestamp,interval)-data.timestamp, Date.now()) : '' },
  timezone: 'UTC',
  zoomAnchor: 'cursor',
  styles: {
    grid: {
      horizontal: { color: '#eeeeee', style: 'solid' },
      vertical: { color: '#eeeeee', style: 'solid' }
    },
    candle: {
      priceMark: { high: { textFamily: CHART_FONT }, low: { textFamily: CHART_FONT }, last: {
        line: { style: 'dashed', size: 1, dashedValue: [1, 3], color: '#303030' },
        text: { backgroundColor: null, color: '#ffffff', family: CHART_FONT, paddingTop: 2, paddingBottom: 2 },
        extendTexts: [{ show: true, position: 'below_price', updateInterval: 1000,
          style: 'fill', color: '#ffffff', backgroundColor: null, size: 12, family: CHART_FONT, weight: 'normal',
          paddingTop: 1, paddingBottom: 2, paddingLeft: 4, paddingRight: 4, borderRadius: 2, borderSize: 0,
          borderColor: 'transparent', borderStyle: 'solid', borderDashedValue: [] }]
      } },
      bar: {
        upColor: '#089981', downColor: '#f23645', noChangeColor: '#899e94',
        upBorderColor: '#089981', downBorderColor: '#f23645',
        upWickColor: '#089981', downWickColor: '#f23645'
      },
      tooltip: { showRule: 'none' }
    },
    indicator: {
      bars: [{ upColor: '#92d2cc', downColor: '#f7a9a7', noChangeColor: '#73829980' }],
      lines: [{ color: '#e5b37d', size: 1.4 }],
      tooltip: { title: { color: '#a5afbf', showParams: false } }
    },
    xAxis: { tickText: { family: CHART_FONT } },
    yAxis: { tickText: { family: CHART_FONT } },
    crosshair: {
      horizontal: { line: { dashedValue: [4, 5] }, text: crosshairBadge },
      vertical: { line: { dashedValue: [4, 5] }, text: crosshairBadge }
    }
  }
})!;
alignLastPrice(chart);
chart.setOffsetRightDistance(liveRightMargin);
chart.setBarSpace(DEFAULT_BAR_SPACE);
let historicalAxisWidth: number | undefined;
function releaseHistoricalAxisWidth(): void {
  if (historicalAxisWidth === undefined) return;
  historicalAxisWidth = undefined;
  chart.setStyles({ yAxis: { size: 'auto' } });
}
function keepHistoricalAxisWidth(savedWidth?: number): void {
  if (!holdingHistoricalView && chart.getVisibleRange().to >= chart.getDataList().length) {
    releaseHistoricalAxisWidth();
    return;
  }
  if (historicalAxisWidth !== undefined) return;
  const width = savedWidth ?? chart.getSize('candle_pane', 'yAxis')?.width;
  if (!width || !Number.isFinite(width)) return;
  // A streaming tick can change the automatically measured axis width and shift all candle x coordinates.
  historicalAxisWidth = width;
  chart.setStyles({ yAxis: { size: width } });
}
function onViewportNavigation(): void {
  unrestoredViewport = undefined;
  releaseHistoricalAxisWidth();
}
chart.subscribeAction('onScroll', event => {
  onViewportNavigation();
  const distance = (event as { distance?: number } | null)?.distance ?? 0;
  if (!movingSavedViewport && distance < 0 && !historyQuotes && chart.getDataList().length &&
      chart.getOffsetRightDistance() >= liveRightMargin - 1) holdingHistoricalView = false;
});
chart.subscribeAction('onZoom', onViewportNavigation);
chart.subscribeAction('onPaneDrag', releaseHistoricalAxisWidth);
let tabs: ReturnType<typeof mountChartTabs> | undefined;
let split: ReturnType<typeof mountSplitScreen> | undefined;
const historyKey=()=>tabs && (split?.key(tabs.id()) ?? tabs.id());
let transferredPage: Page | undefined;
type ChartLocation = Series & { view?: Viewport };
const navigationHistory = createNavigationHistory<ChartLocation>(sameLocation);
const currentSeries = (): Series => ({ instrument: activeInstrument(), interval });
let drawingsReady = Promise.resolve();
let refreshTreeIndicators = () => {};
registerIndicator({name:'CUSTOM',calc:()=>[]});
const indicators = mountIndicators(chart, () => { releaseHistoricalAxisWidth(); tabs?.sync(); refreshTreeIndicators(); },()=>interval,()=>sidebar.openObjects(),price=>alerts.create(price));

const appearance = mountAppearance(chart, get('chart'), settings => {
  releaseHistoricalAxisWidth();
  const previousDigits = digits;
  indicators.setAxisReversed(settings.reverseIndicatorScale);
  split?.refresh();
  updateFormatters(settings.precision, settings.timezone);
  if (previousDigits !== digits) updateView();
  else {
    const current = shownOhlc ?? lastBar;
    shownOhlc = undefined;
    showOhlc(current);
    if (!historyQuotes && lastBar) setPriceBadge(chart, activeInstrument(), lastBar);
  }
});
get('appearance').addEventListener('click', () => appearance.open());
indicators.setAxisReversed(appearance.settings.reverseIndicatorScale);
updateFormatters(appearance.settings.precision, appearance.settings.timezone);

function updateFormatters(precision: number | 'auto', timezone: string): void {
  digits = precision === 'auto' ? instrumentPrecision(symbol) : precision;
  price = priceFormat(digits);
  chartDate = new Intl.DateTimeFormat(appLocale, { dateStyle: 'medium', timeZone: timezone });
  time = new Intl.DateTimeFormat(appLocale, { timeStyle: 'short', timeZone: timezone });
  get('timezone').textContent = timezone === 'UTC' ? 'UTC' : new Intl.DateTimeFormat('ru', { timeZone: timezone, timeZoneName: 'shortOffset' }).formatToParts().find(part => part.type === 'timeZoneName')!.value;
  get('timezone').title = timezone;
}

const { drawings, setTreeIndicators } = mountDrawingWorkspace(chart, api, platform.drawingClose, () => haveBars, error => {
  report(error instanceof Error ? error.message : String(error));
}, activeInstrument, () => interval, {
  tab: () => historyKey(),
  order: direction => navigationHistory.order(historyKey(), direction, currentSeries()),
  replay: direction => {
    const restored = navigationHistory.replay(historyKey(), direction, currentSeries());
    if (!restored) return;
    if (restored.view) replayViewport(restored.view);
    else applyMarket(restored.instrument, restored.interval);
    drawings.notifyHistory();
  },
  drawingsReady: () => drawingsReady,
  drawingAlert:d=>alerts.onDrawing(d),
  drawingRecorded: instrument => { if (instrument === activeInstrument()) navigationHistory.clearRedo(historyKey()); }
});
refreshTreeIndicators = () => setTreeIndicators(indicators.treeItems());
refreshTreeIndicators();
if(platform.accountId)bindLocalData(platform.accountId,api,()=>drawings.whenIdle());
  mountAccountSync(api,()=>drawings.whenIdle(),platform.accountId?firestoreSync(platform.accountId):platform.accountSync,platform.accountId,platform.priceAlerts,{
    ready:()=>drawings.canReceiveDrawings,
    apply:(instrument,batch)=>drawings.receiveDrawings(instrument,batch)
  });
const paperOrders = mountPaperOrders(activeInstrument);

function showOhlc(bar?: KLineData): void {
  ohlc.hidden = !bar;
  if (!bar || bar === shownOhlc) return;
  shownOhlc = bar;
  const values = [chartDate.format(bar.timestamp) + ' ' + time.format(bar.timestamp),
    price.format(bar.open), price.format(bar.high), price.format(bar.low),
    price.format(bar.close), compact.format(bar.volume ?? 0)];
  legend.forEach((node, index) => { node.textContent = values[index]; });
}

let shownOhlc: KLineData | undefined;
const legend = ['', uiText('ОТКР'), uiText('МАКС'), uiText('МИН'), uiText('ЗАКР'), uiText('Объём')].map(label => {
  const field = document.createElement('span');
  const value = document.createElement('strong');
  field.append(`${label} `, value);
  ohlc.append(field);
  return value;
});

function inspectedIndex(data:readonly KLineData[]){
  if(inspectedTime===undefined)return data.length-1;
  const index=candleIndexAtOrAfter(data,inspectedTime);
  return data[index]?.timestamp===inspectedTime?index:-1;
}

let titleBase:{market:Instrument;day:number;open:number}|undefined;
let titleRequest='',nextTitleRequest=0;
function refreshBrowserTitle(){
  if(!webSession)return;
  const market=activeInstrument(),day=dailySessionStart();
  const cached=currentWatchQuote(market);
  if(cached)titleBase={market,day,open:cached.price-cached.change};
  if(lastBar && lastBar.timestamp===day)titleBase={market,day,open:lastBar.open};
  if(lastBar && (titleBase?.market!==market||titleBase.day!==day)){
    const bars=chart.getDataList();
    for(let i=bars.length-1;i>=0&&bars[i].timestamp>=day;i--){
      if(bars[i].timestamp===day){titleBase={market,day,open:bars[i].open};break}
    }
  }
  const open=titleBase?.market===market&&titleBase.day===day?titleBase.open:undefined;
  const title=tabTitle(symbol,source==='binance',price,lastBar?.close,open);
  if(document.title!==title)document.title=title;
  if(!lastBar||open||!remoteSource(source))return;
  const key=market+':'+day;
  if(titleRequest===key&&Date.now()<nextTitleRequest)return;
  titleRequest=key;nextTitleRequest=Date.now()+60000;
  void api.quotes([symbol],source).then(rows=>{
    if(activeInstrument()!==market||dailySessionStart()!==day)return;
    const q=rows.find(row=>row.symbol===symbol&&row.timestamp===day);
    if(q){titleBase={market,day,open:q.price-q.change};refreshBrowserTitle()}
  }).catch(()=>{});
}

function showQuote(bars: KLineData[]): void {
  lastBar = bars.at(-1);
  refreshBrowserTitle();
  setPriceBadge(chart, activeInstrument(), historyQuotes ? undefined : lastBar);
  get('quote').textContent = lastBar ? price.format(lastBar.close) : '—';
  const change = get('quote-change');
  const previous = bars.at(-2)?.close;
  const delta = lastBar && previous ? (lastBar.close / previous - 1) * 100 : null;
  const percent = delta === null ? '' : `${delta >= 0 ? '+' : ''}${watchPrice.format(delta)}%`;
  change.textContent = percent ? `${percent} · ${intervalLabel(interval)}` : '';
  const tabFormat = symbol === 'BTCUSDT' || symbol === 'ETHUSDT' ? wholePrice : price;
  tabs?.quote(lastBar ? tabFormat.format(lastBar.close) : '', percent);
  change.className = delta === null ? '' : delta >= 0 ? 'up' : 'down';
  const data=chart.getDataList();
  const index=inspectedTime===undefined?undefined:inspectedIndex(data);
  indicators.inspect(index!==undefined&&index>=0?index:undefined);
  showOhlc(index===undefined?lastBar:data[index]??lastBar);
  updateDailyWatchQuote();
}

chart.subscribeAction('onCrosshairChange', event => {
  const crosshair = event as Crosshair | null;
  inspectedTime = undefined;
  if (crosshair?.x === undefined || !crosshair.paneId) { indicators.inspect();showOhlc(lastBar); return; }
  const points = chart.convertFromPixel([{ x: crosshair.x, y: crosshair.y }], { paneId: crosshair.paneId });
  const point = Array.isArray(points) ? points[0] : points;
  const bar = chart.getDataList()[point?.dataIndex ?? -1];
  indicators.inspect(bar?point?.dataIndex:undefined);
  inspectedTime = bar?.timestamp;
  showOhlc(bar ?? lastBar);
});
const chartHost = get('chart');
mountSnapshot(platform.exportImage,chart,chartHost,()=>haveBars ? {
  symbol, caption:[symbol,intervalLabel(interval),marketLabel(source)].join(' · '), appearance:appearance.settings
} : undefined,indicators.inspect);
function allowScaleToResize(event: Event): void {
  if (event.target instanceof Element && event.target.closest('[data-price-scale],[data-indicator-scale]')) {
    releaseHistoricalAxisWidth();
  }
}
chartHost.addEventListener('pointerdown', allowScaleToResize, true);
chartHost.addEventListener('wheel', allowScaleToResize, true);
const navigation = get('chart-navigation');
chartHost.parentElement!.addEventListener('pointermove', event => {
  if (navigation.dataset.navigation !== 'hover' || navigation.contains(event.target as Node)) return;
  const paneIds = ['candle_pane', ...new Set(chart.getIndicators().map(indicator => indicator.paneId))];
  const panes = paneIds.flatMap(id => {
    const bounds = chart.getDom(id, 'main')?.getBoundingClientRect();
    return bounds && bounds.height ? [bounds] : [];
  });
  const lowest = panes.reduce<DOMRect | undefined>((bottom, pane) => !bottom || pane.bottom > bottom.bottom ? pane : bottom, undefined);
  const bar = navigation.getBoundingClientRect();
  const active = !event.buttons && lowest && event.clientY >= Math.max(lowest.top, lowest.bottom - 96)
    && event.clientY < lowest.bottom
    && event.clientX >= Math.max(lowest.left, bar.left - 46)
    && event.clientX <= Math.min(lowest.right, bar.right + 46);
  navigation.toggleAttribute('data-revealed', Boolean(active));
});
chartHost.parentElement!.addEventListener('pointerleave', () => navigation.removeAttribute('data-revealed'));
window.addEventListener('blur', () => navigation.removeAttribute('data-revealed'));
chartHost.addEventListener('pointerleave', () => {
  inspectedTime = undefined;
  indicators.inspect();
  showOhlc(lastBar);
});
const inspection = document.createElement('span');
inspection.className = 'drawing-sr-only';
inspection.setAttribute('role', 'status');
chartHost.after(inspection);
chartHost.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !haveBars) return;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  // The document-level drawing handler owns arrows while a drawing is selected.
  if (!get('object-toolbar').hidden) return;
  const data = chart.getDataList();
  const index=inspectedIndex(data);
  const next = Math.max(0, Math.min(data.length - 1, index + (event.key === 'ArrowLeft' ? -1 : 1)));
  const bar = data[next];
  if (!bar) return;
  event.preventDefault();
  inspectedTime = bar.timestamp;
  indicators.inspect(next);
  const range = chart.getVisibleRange();
  if (next < range.from || next >= range.to) chart.scrollToTimestamp(bar.timestamp);
  showOhlc(bar);
  inspection.textContent = uiPhrase`${legend[0].textContent}. Открытие ${legend[1].textContent}, максимум ${legend[2].textContent}, минимум ${legend[3].textContent}, закрытие ${legend[4].textContent}, объём ${legend[5].textContent}.`;
});

function setStatusForPage(earliest?: number, issue?: string, verified = false): void {
  if (remoteSource(source)) {
    if (verified && !issue) lastVerified = Date.now();
    const stamp = lastVerified ? uiPhrase` · Последняя проверка ${time.format(lastVerified)}` : '';
    if (issue) message(`${haveBars ? uiText('Свечи не обновлены') : uiText('Источник данных недоступен')} · ${marketError(issue)}${stamp}`, 'error');
    else if (historyError) message(uiPhrase`Исторические свечи недоступны · ${marketError(historyError)}${stamp}`, 'error');
    else if (lastVerified) message(uiPhrase`${SOURCE_LABELS[source]} · обновлено в ${time.format(lastVerified)}`, 'online');
  }
  else if (issue ?? historyError) report((issue ?? historyError)!);
  else if (source === 'demo') message(uiText('Демоданные · смоделированные свечи'));
  else message(uiText('Данные CSV · сохранены на этом компьютере'));
  get('history').textContent = source === 'binance' && earliest
    ? uiPhrase`Торгуется с ${date.format(earliest)}` : '';
}

get('dismiss-line-alert').addEventListener('click', () => { get('line-alert').hidden = true; });
const quoteBars = () => historyQuotes ?? chart.getDataList().slice(-2);

function setHistoryQuotes(bars?: KLineData[]): void {
  const wasHistorical = Boolean(historyQuotes);
  historyQuotes = bars;
  if (wasHistorical !== Boolean(bars)) chart.setStyles({ candle: { priceMark: { last: { show: !bars } } } });
}

async function loadPageAtAnchor(request: Series, latest: Page, anchor: number, newerBars: number, loader=mainLoads): Promise<Page | undefined> {
  if (latest.bars.some(bar => bar.timestamp === anchor)) return latest;
  const next = shiftBucket(anchor,request.interval);
  const newest = latest.bars.at(-1)?.timestamp ?? Infinity;
  const before = Math.min(shiftBucket(anchor,request.interval,newerBars+1), Number.isFinite(newest) ? shiftBucket(newest,request.interval) : Infinity);
  if (before <= anchor) return;
  const page = await loader.load({ ...request, before });
  if (page.bars.some(bar => bar.timestamp === anchor)) return page;
  // A data gap after the anchor can make a provider return only its newer contiguous tail.
  if (before > next && page.bars.length && page.bars[0].timestamp > anchor) {
    const exact = await loader.load({ ...request, before: next });
    if (exact.bars.at(-1)?.timestamp === anchor) return exact;
  }
}

// A stream snapshot cannot replace a failed initial history request.
let recoveryTimer:ReturnType<typeof setTimeout>|undefined;
let fetchingHistory=false;
function wakeHistory(){
  if(fetchingHistory || recoveryTimer===undefined || document.hidden || !navigator.onLine) return;
  clearTimeout(recoveryTimer);
  recoveryTimer=undefined;
  recoverWebHistory(generation,0,true);
}
if(document.documentElement.hasAttribute('data-web')){
  window.addEventListener('online',wakeHistory);
  document.addEventListener('visibilitychange',wakeHistory);
}
function recoverWebHistory(token:number,attempt=0,immediate=false) {
  if(!webSession || !remoteSource(source) || token!==generation || recoveryTimer!==undefined) return;
  const request={instrument:activeInstrument(),interval};
  recoveryTimer=setTimeout(async()=>{
    if(token!==generation) return;
    if(chart.getDataList().length>2) { recoveryTimer=undefined; return; }
    if(navigator.onLine && !document.hidden && !pendingInterval){
      fetchingHistory=true;
      const page=await api.bars(request,0).catch(()=>undefined);
      if(token!==generation) return;
      fetchingHistory=false;
      if(!pendingInterval && page && page.bars.length>2 && chart.getDataList().length<=2){
        transferredPage=page;
        updateView('latest');
        return;
      }
    }
    recoveryTimer=undefined;
    recoverWebHistory(token,attempt+1);
  },immediate?0:Math.min(60000,2000*3**Math.min(attempt,4)));
}

chart.setDataLoader({
  async getBars({ type, timestamp, symbol: requestedSymbol, period, callback }) {
    if (requestedSymbol.ticker !== activeInstrument() || period !== periods[interval] || (type !== 'init' && !haveBars)) {
      callback([]);
      return;
    }
    const token = generation;
    const request = { instrument: activeInstrument(), interval };
    if (type === 'backward') {
      // Initial data is applied at the right edge before the historical anchor is restored.
      // Defer this boundary check so only a visible right edge requests a newer page.
      await Promise.resolve();
      if (token !== generation) return;
      const newest = historyQuotes?.at(-1)?.timestamp;
      if (timestamp === null || !historyQuotes) { callback([]); return; }
      if (newest === undefined || newest <= timestamp) { callback([], { backward: true }); return; }
      if (chart.getVisibleRange().to < chart.getDataList().length) { callback([], { backward: true }); return; }
      try {
        const before = Math.min(shiftBucket(newest,request.interval),shiftBucket(timestamp,request.interval,newerPageBars+1));
        const page = await mainLoads.load({ ...request, before });
        if (token !== generation) return;
        const snapshots = new Map(quoteBars().map(bar => [bar.timestamp, bar]));
        const rows = page.bars.filter(bar => bar.timestamp > timestamp).map(bar => snapshots.get(bar.timestamp) ?? bar);
        const reachedLatest = (rows.at(-1)?.timestamp ?? timestamp) >= (quoteBars().at(-1)?.timestamp ?? newest);
        if (reachedLatest) setHistoryQuotes();
        callback(rows, { backward: !reachedLatest && rows.length > 0 });
        if (reachedLatest) showQuote(quoteBars());
        if (page.error) report(page.error);
        else if (!rows.length) report(uiText('На следующем участке нет свечей. Можно вернуться к последней свече.'));
      } catch (error) {
        if (token !== generation) return;
        callback([]);
        report((error as Error).message);
      }
      return;
    }
    const initialView = type === 'init' ? preparedInterval : undefined;
    const prepared = initialView === 'latest' ? undefined : initialView;
    const viewport = type === 'init' && !initialView ? savedViewport() : undefined;
    if (initialView) preparedInterval = undefined;
    try {
      const transferred = type==='init' ? transferredPage : undefined;
      if (type==='init') transferredPage=undefined;
      const latest = prepared?.page ?? transferred ?? await mainLoads.load({ ...request, before: timestamp ?? undefined },error=>{
        if (token===generation) setStatusForPage(undefined,error);
      },webSession && type==='init'?1:Infinity);
      if (token !== generation) return;
      let result = latest;
      let unavailable = false;
      if (viewport && !viewport.following && !latest.bars.some(bar => bar.timestamp === viewport.anchor)) {
        const page = await loadPageAtAnchor(request, latest, viewport.anchor, 12).catch(() => undefined);
        if (token !== generation) return;
        if (page) {
          result = page;
          setHistoryQuotes(latest.bars.slice(-2));
        } else unavailable = true;
      }
      if (type === 'init') {
        haveBars = result.bars.length > 0;
        const retrying=webSession && remoteSource(source) && result.error && result.bars.length<=2 &&
          !/HTTP (403|451|418|429)|лимит запросов|rate limit/i.test(result.error);
        if(retrying) recoverWebHistory(token);
        showEmpty(haveBars ? undefined : source === 'import'
          ? (result.error ? marketError(result.error) : uiPhrase`Для ${symbol} импортируйте CSV с интервалом ${intervalLabel(interval)} или меньше.`) : uiText('Нет свечей. Проверьте источник данных или нажмите «К последней свече».'));
        setStatusForPage(result.earliest, result.error, haveBars);
        if(retrying && !haveBars) showEmpty(SOURCE_LABELS[source]+(appLanguage==='ru'
          ? ' · Не удалось получить историю. Повторяем подключение автоматически.'
          : ' · History unavailable. Reconnecting automatically.'));
        liveError = Boolean(result.error);
        if (remoteSource(source)) {
          if (result.error) paperOrders.interrupt(request.instrument);
          else if (haveBars) paperOrders.verify(request.instrument);
        }
      } else {
        const hadIssue = historyError;
        historyError = result.error;
        if (!liveError && (historyError || hadIssue)) setStatusForPage(result.earliest);
      }
      callback(result.bars, { forward: result.more, backward: type === 'init' && Boolean(historyQuotes) });
      if (type === 'init') {
        if (haveBars && prepared) restoreIntervalAnchor(prepared);
        else if (haveBars && viewport && !unavailable) restoreViewport(viewport);
        if (unavailable) {
          unrestoredViewport = viewport;
          report(uiText('Сохранённый участок графика недоступен. Показаны доступные свечи.'));
        }
        showQuote(historyQuotes ?? result.bars);
        chartHost.classList.remove('loading');
        if (haveBars) {
          performance.mark('analogue-candles-ready');
          split?.ready();
          afterLatestLoad?.();
        }
        afterLatestLoad=undefined;
      }
    } catch (error) {
      if (token !== generation) return;
      if (type === 'init') setStatusForPage(undefined, (error as Error).message);
      if (type === 'init') showEmpty(uiText('Не удалось загрузить график. Выберите другой источник.'));
      if (type === 'init') get('chart').classList.remove('loading');
      if (type === 'init') {
        liveError = true;
        recoverWebHistory(token);
        if (remoteSource(source)) paperOrders.interrupt(request.instrument);
      }
      else {
        historyError = (error as Error).message;
        if (!liveError) setStatusForPage(DETAILS[symbol]?.start);
      }
      callback([], { forward: type === 'forward', backward: false });
    }
  },
  subscribeBar({ symbol: requestedSymbol, period, callback }) {
    if (!remoteSource(source) || requestedSymbol.ticker !== activeInstrument() || period !== periods[interval]) return;
    unsubscribeLive?.();
    const token = generation;
    const request = { instrument: activeInstrument(), interval };
    const earliest = source === 'binance' ? DETAILS[symbol].start : undefined;
    let id = 0;
    const active = (candidate: number) => token === generation && candidate === id && id !== 0;
    const online = () => {
      if(recoveryTimer!==undefined && chart.getDataList().length<=2) return;
      if (liveError || lastVerified === undefined || time.format(lastVerified) !== time.format(Date.now())) {
        liveError = false;
        setStatusForPage(earliest, undefined, true);
      } else lastVerified = Date.now();
    };
    const update = (latest: KLineData, history: KLineData[], snapshot=false) => {
      const previous = quoteBars().at(-1);
      if (previous && latest.timestamp < previous.timestamp) return;
      const newQuote = !previous || latest.timestamp > previous.timestamp || latest.close !== previous.close;
      const crossed = !snapshot && newQuote ? drawings.crossedLevels(request.instrument, previous?.close, latest.close) : [];
      keepHistoricalAxisWidth();
      if(!snapshot) online();
      if (!haveBars) { haveBars = true; showEmpty(); }
      if (historyQuotes) {
        const cached = historyQuotes.at(historyQuotes.at(-1)?.timestamp === latest.timestamp ? -2 : -1);
        const recovered = history.at(-1);
        const beforeLatest = recovered && (!cached || recovered.timestamp >= cached.timestamp) ? recovered : cached;
        historyQuotes = beforeLatest ? [beforeLatest, latest] : [latest];
      } else {
        // A coarse historical view can include the newest candle. Keep its left edge steady
        // if the chart engine treats the next candle as a live-follow append in that state.
        const bars = chart.getDataList();
        const range = chart.getVisibleRange();
        const anchor = holdingHistoricalView && range.to >= bars.length && latest.timestamp > (previous?.timestamp ?? 0)
          ? bars[range.from]?.timestamp : undefined;
        const x = anchor === undefined ? undefined : candleX(anchor);
        for (const bar of history) callback(bar);
        callback(latest);
        if (anchor !== undefined && x !== undefined) {
          const next = candleX(anchor);
          if (next !== undefined && Math.abs(next - x) >= 1) moveSavedViewport(x - next);
          keepHistoricalAxisWidth();
        }
      }
      showQuote(quoteBars());
      if(snapshot) return; // A periodic snapshot cannot verify paper fills or crossings.
      if (crossed.length) {
        get('line-alert-message').textContent = symbol+uiText(' · пересечение: ')+crossed.map(d => d.name ??
          (d.kind === 'zone' ? d.anchors.map(anchor => price.format(anchor.value)).join('–') : price.format(d.anchors[0].value))).join(', ');
        get('line-alert').hidden = false;
      }
      try { paperOrders.update(request.instrument, latest, previous, history, (timestamp,count)=>shiftBucket(timestamp,request.interval,count)); }
      catch (error) { report(error instanceof Error ? error.message : String(error)); }
    };
    if (isSpotSource(source) && !api.streamsSpot) {
      let disposed = false;
      const polling=spotPolling(async()=>{
          const bars = await api.refresh(request,0);
          if (disposed || token !== generation) return;
          const previous = quoteBars().at(-1);
          const currentBars = bars.filter(bar => !previous || bar.timestamp >= previous.timestamp);
          const latest = currentBars.pop();
          if (!latest) return;
          if (latest.timestamp !== previous?.timestamp || latest.close !== previous.close || latest.open !== previous.open ||
              latest.volume !== previous.volume || latest.high !== previous.high || latest.low !== previous.low) update(latest,currentBars);
          else { online(); paperOrders.verify(request.instrument); }
      }, error=>{
          if (!disposed && token === generation) {
            liveError = true;
            paperOrders.interrupt(request.instrument);
            setStatusForPage(undefined,(error as Error).message);
          }
      },liveError);
      reconnectLive = () => void polling.poll();
      unsubscribeLive = () => {
        disposed = true;
        polling.stop();
        unsubscribeLive = reconnectLive = undefined;
      };
      return;
    }
    let fallback:ReturnType<typeof spotPolling>|undefined;
    function stopFallback(){fallback?.stop();fallback=undefined;}
    function startFallback(){
      if(!webSession || fallback) return;
      const poller=spotPolling(async()=>{
        if(document.hidden || !navigator.onLine || recoveryTimer!==undefined) return;
        const rows=await api.refresh(request,0);
        if(fallback!==poller || token!==generation) return;
        const previous=quoteBars().at(-1);
        const history=rows.filter(b=>!previous || b.timestamp>=previous.timestamp);
        const latest=history.pop();
        if(!latest || latest.timestamp!==bucketStart(Date.now(),request.interval)) throw Error('stale');
        update(latest,history,true);
        message((appLanguage==='ru'?'Резервное обновление · ':'Periodic updates · ')+time.format(Date.now()),'waiting');
      },()=>{
        if(fallback===poller && token===generation) message(appLanguage==='ru'?'Нет связи с биржей · повторяем подключение':'Exchange unavailable · retrying','error');
      },true);
      fallback=poller;
    }
    const unlisten = api.onLive(event => {
      if (!active(event.id)) return;
      if ('state' in event) {
        if (event.state === 'reconnecting') {
          startFallback();
          liveError = true;
          paperOrders.interrupt(request.instrument);
          setStatusForPage(earliest, event.error);
        }
        if (event.state === 'online') { stopFallback(); online(); paperOrders.verify(request.instrument); }
        return;
      }
      stopFallback();
      update(event.current,event.history);
    });
    reconnectLive = () => {
      const next = id = ++liveId;
      void api.startLive(next, request, quoteBars().at(-1)?.timestamp).catch(error => {
        if (!active(next)) return;
        liveError = true;
        paperOrders.interrupt(request.instrument);
        setStatusForPage(earliest, (error as Error).message);
      });
    };
    unsubscribeLive = () => {
      const stopped = id;
      stopFallback();
      id = 0;
      unsubscribeLive = reconnectLive = undefined;
      unlisten();
      void api.stopLive(stopped).catch(() => undefined);
    };
    reconnectLive();
  },
  unsubscribeBar() { unsubscribeLive?.(); }
});

let dismissChartMenu = () => {};
const pricePane = 'candle_pane';
type ManualAxis = YAxis & { getAutoCalcTickFlag(): boolean; setAutoCalcTickFlag(flag: boolean): void; setRange(range: AxisRange): void };
const viewportByTab = new Map<string, Map<string, Viewport>>();
const languageViewportKey = 'language-switch-viewports';
const webSession = document.documentElement.hasAttribute('data-web');
try {
  const saved = sessionStorage.getItem(languageViewportKey) ?? (webSession ? preferences.getItem(webViewKey) : null);
  sessionStorage.removeItem(languageViewportKey);
  if (saved) {
    for (const [tab,views] of decodeViews(saved)) viewportByTab.set(tab,views);
  }
} catch { /* The chart can still open with its usual saved tab layout. */ }
const viewportKey = () => `${activeInstrument()}:${interval}`;
const tabViewports = () => viewportByTab.get(historyKey() ?? '');
const savedViewport = () => tabViewports()?.get(viewportKey());
const priceAxis = () => chart.getYAxes({ paneId: pricePane })[0] as ManualAxis | undefined;
const candleX = (timestamp: number) => (chart.convertToPixel({ timestamp }, { paneId: pricePane }) as { x?: number }).x;

function moveSavedViewport(distance: number): void {
  movingSavedViewport = true;
  try { chart.scrollByDistance(distance); }
  finally { movingSavedViewport = false; }
}

function captureViewport(): Viewport | undefined {
  if (!haveBars || (unrestoredViewport && savedViewport() === unrestoredViewport)) return;
  const bars = chart.getDataList();
  if(webSession && remoteSource(source) && bars.length<=2) return;
  const { to } = chart.getVisibleRange();
  const anchor = bars[Math.min(to, bars.length) - 1]?.timestamp;
  if (anchor === undefined) return;
  const width = chart.getSize(pricePane, 'main')?.width;
  const x = candleX(anchor);
  if (width === undefined || x === undefined) return;
  const axis = priceAxis();
  const following = !holdingHistoricalView && !historyQuotes && to >= bars.length;
  return { zoom: chart.getBarSpace().bar, anchor, rightInset: width - x, following,
    indicatorRanges: captureIndicatorRanges(chart),
    priceRange: axis?.getAutoCalcTickFlag() === false ? { ...axis.getRange() } : undefined,
    axisWidth: following ? undefined : chart.getSize(pricePane, 'yAxis')?.width };
}

function rememberViewport(view = captureViewport(), tab = historyKey(), viewKey = viewportKey()): void {
  if (!tab || !view) return;
  const views = viewportByTab.get(tab) ?? new Map<string, Viewport>();
  viewportByTab.set(tab, views);
  views.delete(viewKey);
  views.set(viewKey, view);
  if (views.size > 48) views.delete(views.keys().next().value!);
}

function restoreViewport(view: Viewport): void {
  const bars = chart.getDataList();
  const anchor = view.following ? bars.at(-1)?.timestamp : view.anchor;
  if (anchor === undefined) return;
  const axis = priceAxis();
  restoreIndicatorRanges(chart,view.indicatorRanges);
  if (axis && view.priceRange) {
    const range=view.priceRange;
    if(webSession && view.following && !bars.slice(-30).some(b=>b.high>=range.realFrom && b.low<=range.realTo))
      axis.setAutoCalcTickFlag(true);
    else axis.setRange(range);
  }
  if (view.priceRange || Object.keys(view.indicatorRanges ?? {}).length) chart.resize();
  const width = chart.getSize(pricePane, 'main')?.width;
  const x = candleX(anchor);
  if (width !== undefined && x !== undefined) moveSavedViewport(width - view.rightInset - x);
  holdingHistoricalView = !view.following;
  keepHistoricalAxisWidth(view.axisWidth);
}

function sameLocation(a:ChartLocation,b:ChartLocation):boolean {
  if (a.instrument!==b.instrument || a.interval!==b.interval) return false;
  const x=a.view, y=b.view;
  if (!x || !y) return x===y;
  return x.zoom===y.zoom && x.following===y.following && (x.following || x.anchor===y.anchor)
    && Math.abs(x.rightInset-y.rightInset)<0.5
    && JSON.stringify(x.indicatorRanges)===JSON.stringify(y.indicatorRanges)
    && x.priceRange?.from===y.priceRange?.from && x.priceRange?.to===y.priceRange?.to;
}

function replayViewport(view:Viewport) {
  if (pendingInterval) intervalLoads.cancel();
  pendingInterval = undefined;
  unrestoredViewport=undefined;
  releaseHistoricalAxisWidth();
  rememberViewport(view);
  if (!view.priceRange) priceAxis()?.setAutoCalcTickFlag(true);
  if (!haveBars || (view.following ? historyQuotes : !chart.getDataList().some(bar=>bar.timestamp===view.anchor))) {
    // The target may be on a different loaded page. Use the existing tab restore path.
    updateView();
    return;
  }
  chartHost.classList.remove('loading');
  chart.setBarSpace(view.zoom);
  restoreViewport(view);
  chart.resize();
}

// Only gestures originating from the user create steps. Live data, chart layout
// and restoring a tab may also scroll the engine, but must never add history.
function startViewChange(gesture?:object) {
  const tab=historyKey();
  const view=captureViewport();
  if (!view || !tab) return;
  const version=generation;
  const before={...currentSeries(),view};
  return (allowReload=false)=>{
    if (historyKey()!==tab || (version!==generation && !allowReload)) return;
    if (activeInstrument()!==before.instrument || interval!==before.interval) return;
    const afterView=captureViewport();
    if (!afterView) return;
    const after={...currentSeries(),view:afterView};
    if (sameLocation(before,after)) return;
    navigationHistory.record(tab,before,after,gesture);
    drawings.clearRedo(before.instrument);
    drawings.notifyHistory();
  };
}

let afterLatestLoad: (()=>void) | undefined;
function changeView(action:()=>void) {
  const finish=startViewChange();
  action();
  if (haveBars) finish?.();
  else if (finish) afterLatestLoad=()=>finish(true);
}

let dragView: {id:number; finish:ReturnType<typeof startViewChange>} | undefined;
chartHost.addEventListener('pointerdown',event=>{
  if (event.button===0 && event.isPrimary) dragView={id:event.pointerId,finish:startViewChange()};
},true);
function endDragView(event:PointerEvent) {
  if (dragView?.id!==event.pointerId) return;
  const {finish}=dragView;
  dragView=undefined;
  finish?.();
}
window.addEventListener('pointerup',endDragView,true);
window.addEventListener('pointercancel',endDragView,true);
window.addEventListener('blur',()=>{dragView=undefined;});

let wheelGroup: {kind:string;time:number} | undefined;
let finishWheel: ReturnType<typeof startViewChange>;
let wheelTimer:ReturnType<typeof setTimeout>|undefined;
function flushWheel() {
  clearTimeout(wheelTimer);
  finishWheel?.();
  finishWheel=undefined;
}
window.addEventListener('wheel',event=>{
  if (!(event.target instanceof Element) || !chartHost.contains(event.target)) return;
  const kind=event.target.closest<HTMLElement>('[data-indicator-scale]')?.dataset.indicatorScale ??
    (event.target.closest('[data-price-scale]')?'price':event.shiftKey || (webSession && Math.abs(event.deltaX)>Math.abs(event.deltaY))?'pan':'zoom');
  // Rendering a dense chart can delay delivery of the next wheel event.
  const time=event.timeStamp;
  const newGesture=!wheelGroup || kind!==wheelGroup.kind || time-wheelGroup.time>320;
  if (!webSession || newGesture) flushWheel();
  if (!wheelGroup || newGesture) wheelGroup={kind,time};
  wheelGroup.time=time;
  // Keep the first viewport during a burst. Key and pointer actions flush it synchronously.
  finishWheel??=startViewChange(wheelGroup);
  clearTimeout(wheelTimer);
  wheelTimer=setTimeout(flushWheel,webSession?100:0);
},{capture:true, passive:true});
for (const name of ['keydown','pointerdown'] as const) {
  window.addEventListener(name,()=>{flushWheel();wheelGroup=undefined;},true);
}
chartHost.addEventListener('dblclick',event=>{
  if (!(event.target instanceof Element) || !event.target.closest('[data-price-scale],[data-indicator-scale]')) return;
  const finish=startViewChange();
  setTimeout(()=>finish?.(),0);
},true);

function restoreIntervalAnchor(view: IntervalWindow): void {
  const axis = priceAxis();
  if (axis && view.priceRange) {
    axis.setRange(view.priceRange);
    chart.resize();
  }
  const x = candleX(view.anchor);
  if (x !== undefined) moveSavedViewport(chart.getBarSpace().halfBar - x);
  holdingHistoricalView = true;
  keepHistoricalAxisWidth();
}

function updateView(initialView?: IntervalWindow | 'latest', configureChart?: () => void): void {
  fetchingHistory=false;
  clearTimeout(recoveryTimer);
  recoveryTimer=undefined;
  afterLatestLoad=undefined;
  mainLoads.cancel();
  generation += 1;
  haveBars = false;
  dismissChartMenu();
  alerts.redraw();
  releaseHistoricalAxisWidth();
  if (pendingInterval) intervalLoads.cancel();
  pendingInterval = undefined;
  preparedInterval = initialView;
  holdingHistoricalView = false;
  unrestoredViewport = undefined;
  const view = initialView === 'latest' ? undefined : initialView;
  setHistoryQuotes(view?.latest);
  keepMarketMetadata(activeInstrument());
  updateFormatters(appearance.settings.precision, appearance.settings.timezone);
  tabs?.sync();
  get('line-alert').hidden = true;
  historyError = undefined;
  liveError = false;
  lastVerified = undefined;
  inspectedTime = undefined;
  chartHost.classList.add('loading');
  historyButton.hidden = source !== 'binance' && !download;
  preferences.setItem('source', source);
  preferences.setItem('symbol', symbol);
  preferences.setItem('interval', interval);
  get('instrument-title').textContent = symbol;
  get('object-symbol').textContent = symbol;
  get('object-symbol').title = SOURCE_LABELS[source];
  const market = get('market-type');
  market.textContent = marketLabel(source);
  market.title = SOURCE_LABELS[source];
  get('symbol-picker-button').setAttribute('aria-label',uiPhrase`Поиск инструментов · ${symbol} · ${SOURCE_LABELS[source]}`);
  get('instrument-name').textContent = instrumentLabel(symbol);
  get('history').textContent = '';
  chartControls.updateInterval(interval);
  indicators.refreshInterval();
  const instrument = activeInstrument();
  chartControls.rememberMarket(instrument);
  for (const [listing, button] of watchRows) button.setAttribute('aria-current', String(listing === instrument));
  message(uiText('Загрузка свечей'), 'waiting');
  showQuote([]);
  showEmpty();
  configureChart?.();
  const viewport = savedViewport();
  if(webSession && !view?.priceRange) priceAxis()?.setAutoCalcTickFlag(true);
  const zoom = view?.zoom ?? (initialView === 'latest' ? undefined : viewport?.zoom);
  if (zoom !== undefined) chart.setBarSpace(zoom);
  const changedInstrument = chart.getSymbol()?.ticker !== activeInstrument() || chart.getSymbol()?.pricePrecision !== digits;
  const changedPeriod = chart.getPeriod() !== periods[interval];
  if (platform.accountId && (changedInstrument||changedPeriod)) window.dispatchEvent(new Event('ts-series-change'));
  if (changedInstrument) chart.setSymbol({ ticker: activeInstrument(), pricePrecision: digits, volumePrecision: 0 });
  if (changedPeriod) chart.setPeriod(periods[interval]);
  if (!changedInstrument && !changedPeriod) chart.resetData();
  appearance.setInstrument(symbol, source === 'demo');
  drawingsReady = drawings.show(activeInstrument()).catch(error => report((error as Error).message));
}

const groups: { label: string; symbols: readonly SymbolName[] }[] = [
  { label: uiText('Криптовалюты'), symbols: SYMBOLS.slice(0, 3) },
  { label: uiText('Индексы и энергоносители'), symbols: SYMBOLS.slice(3) }
];
const quoteCells = new Map<Instrument, { last: HTMLElement; change: HTMLElement; percent: HTMLElement }>();
const watchGroups = new Map<HTMLDetailsElement, HTMLButtonElement[]>();
const watchRows = new Map<Instrument, HTMLButtonElement>();
function rowFor(instrument: Instrument): HTMLButtonElement {
  const existing = watchRows.get(instrument);
  if (existing) return existing;
  const [feed, ticker] = instrumentParts(instrument);
  keepMarketMetadata(instrument);
  const button = document.createElement('button');
  button.className = 'asset';
  button.dataset.symbol = ticker;
  button.dataset.instrument = instrument;
  const flagKey = 'watchlist-flag-' + instrument;
  const refreshFlag = () => {
    const saved = preferences.getItem(flagKey);
    const flagged = (saved ?? (feed === 'binance' ? preferences.getItem('watchlist-flag-' + ticker) : null)) === 'true';
    button.dataset.flagged = String(flagged);
    const name = `${ticker} · ${SOURCE_LABELS[feed]} · ${instrumentLabel(ticker)}`;
    button.title = name + (flagged ? uiText(' · Снять метку') : uiText(' · Поставить метку')) + ' (F)';
    button.setAttribute('aria-label', name + (flagged ? uiText(', с меткой') : ''));
  };
  const toggleFlag = (event: Event) => {
    event.preventDefault();
    preferences.setItem(flagKey, String(button.dataset.flagged !== 'true'));
    refreshFlag();
  };
  button.addEventListener('watchlist:flag', toggleFlag);
  button.addEventListener('keydown', event => {
    if (event.code === 'KeyF' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.stopPropagation(); toggleFlag(event);
    }
  });
  refreshFlag();
  const badge = document.createElement('span');
  badge.className = 'asset-badge';
  badge.innerHTML = instrumentBadge(ticker);
  badge.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.className = 'asset-text';
  const code = document.createElement('span');
  code.className = 'asset-symbol';
  code.textContent = ticker.replace(/USDT$/, '');
  text.append(badge, code);
  if (feed !== 'binance') {
    const market = document.createElement('small');
    market.className = 'asset-market';
    market.textContent = marketLabel(feed);
    text.append(market);
  }
  const last = document.createElement('span');
  last.className = 'asset-price';
  last.dataset.watchColumn = 'price';
  const change = document.createElement('span');
  change.className = 'asset-change';
  change.dataset.watchColumn = 'change';
  const percent = document.createElement('span');
  percent.className = 'asset-change';
  percent.dataset.watchColumn = 'percent';
  quoteCells.set(instrument, { last, change, percent });
  button.append(text, last, change, percent);
  button.addEventListener('click', () => selectMarket(instrument));
  button.setAttribute('aria-current', String(instrument === activeInstrument()));
  watchRows.set(instrument, button);
  return button;
}

for (const { label, symbols } of groups) {
  const group = document.createElement('details');
  group.open = true;
  group.className = 'asset-group';
  const rows: HTMLButtonElement[] = [];
  const heading = document.createElement('summary');
  heading.textContent = label;
  group.append(heading);
  for (const ticker of symbols) {
    const row = rowFor(`binance:${ticker}`);
    group.append(row);
    rows.push(row);
  }
  watchGroups.set(group, rows);
  get('watchlist').append(group);
}

function selectMarket(instrument: Instrument): void {
  const before = activeInstrument();
  if (before === instrument) return;
  const [feed,ticker] = instrumentParts(instrument);
  if (isSpotSource(feed) && !spotSymbols(feed).has(ticker) && !watchRows.has(instrument)) return;
  recordNavigation({ instrument, interval });
  applyMarket(instrument);
}

function recordNavigation(next: Series): void {
  const tab = historyKey();
  const before = currentSeries();
  if (tab) navigationHistory.record(tab, before, next);
  drawings.clearRedo(before.instrument);
  if (before.instrument !== next.instrument) drawings.clearRedo(next.instrument);
}

function applyMarket(instrument: Instrument, restoredInterval = interval): void {
  rememberViewport();
  [source, symbol] = instrumentParts(instrument);
  interval = restoredInterval;
  updateView();
  if (isSpotSource(source) && !spotListings.has(source)) void loadSpotMarkets(source).catch(() => undefined);
}

function selectInterval(choice: Interval): void {
  if (pendingInterval?.choice === choice) return;
  if (interval === choice) {
    if (pendingInterval) chartHost.classList.remove('loading');
    if (pendingInterval) intervalLoads.cancel();
    pendingInterval = undefined;
    return;
  }
  const bars = chart.getDataList();
  const range = chart.getVisibleRange();
  // Sample just inside the plot so a candle touching the left border does not
  // become the anchor when it is already clipped by the pane.
  const points = chart.convertFromPixel([{ x: Math.min(2, chart.getBarSpace().halfBar) }], { paneId: pricePane });
  const index = Array.isArray(points) ? Math.max(0, points[0]?.dataIndex ?? range.from) : range.from;
  const left = haveBars && (holdingHistoricalView || historyQuotes || range.to < bars.length) ? bars[index]?.timestamp : undefined;
  if (left === undefined) {
    recordNavigation({ instrument: activeInstrument(), interval: choice });
    rememberViewport();
    interval = choice;
    updateView('latest');
    return;
  }

  const pending = { choice };
  if (pendingInterval) intervalLoads.cancel();
  pendingInterval = pending;
  const axis = priceAxis();
  const priceRange = axis?.getAutoCalcTickFlag() === false ? { ...axis.getRange() } : undefined;
  const zoom = chart.getBarSpace().bar;
  const request = { instrument: activeInstrument(), interval: choice };
  const anchor = bucketStart(left, choice);
  chartHost.classList.add('loading');
  void (async () => {
    try {
      const latest = await intervalLoads.load(request,report);
      if (pendingInterval !== pending) return;
      const page = await loadPageAtAnchor(request, latest, anchor, newerPageBars, intervalLoads);
      if (pendingInterval !== pending) return;
      if (!page) {
        throw new Error(uiPhrase`Свечи ${intervalLabel(choice)} за ${chartDate.format(left)} недоступны. Сохранён текущий вид графика.`);
      }
      // Only a successful, still-current historical switch belongs in the history.
      recordNavigation(request);
      rememberViewport();
      interval = choice;
      updateView({ page, anchor, zoom, priceRange, ...(page !== latest ? { latest: latest.bars.slice(-2) } : {}) });
    } catch (error) {
      if (pendingInterval !== pending) return;
      if (pendingInterval) intervalLoads.cancel();
      pendingInterval = undefined;
      chartHost.classList.remove('loading');
      report((error as Error).message);
    }
  })();
}

const sortFields = ['symbol', 'price', 'change', 'percent'] as const;
const sortDirections = ['original', 'ascending', 'descending'] as const;
let sortField = preference('watch-sort-field', sortFields, 'symbol');
let sortDirection = preference('watch-sort-direction', sortDirections, 'original');
const headers = [...document.querySelectorAll<HTMLButtonElement>('[data-watch-sort]')];
const watchStatus = get('watch-status');
let quoteRunning=false,quoteAgain=false;
let backgroundDue=0;
const foldedGroups=new WeakSet<HTMLDetailsElement>();
let watchTimer:ReturnType<typeof setTimeout>|undefined;
const lastQuotes = new Map<Instrument, Quote>();

function sortWatchlist(): void {
  for (const button of headers) {
    const direction = button.dataset.watchSort === sortField ? sortDirection : 'original';
    button.setAttribute('aria-pressed', String(direction !== 'original'));
    const label = button.querySelector('span')!.textContent;
    button.setAttribute('aria-label', direction === 'original' ? uiPhrase`Сортировать по полю «${label}»` : `${label}, ${direction === 'ascending' ? uiText('по возрастанию') : uiText('по убыванию')}`);
    button.querySelector('.sort-direction')!.textContent = direction === 'ascending' ? '↑' : direction === 'descending' ? '↓' : '';
  }
  const field = sortField;
  const direction = sortDirection === 'descending' ? -1 : 1;
  const focus = document.activeElement as HTMLElement | null;
  for (const [group, original] of watchGroups) {
    const ordered = sortDirection === 'original' ? original : [...original].sort((a, b) => {
      const left = a.dataset.instrument as Instrument;
      const right = b.dataset.instrument as Instrument;
      if (field === 'symbol') return a.dataset.symbol!.localeCompare(b.dataset.symbol!) * direction;
      const lhs = currentWatchQuote(left)?.[field];
      const rhs = currentWatchQuote(right)?.[field];
      if (lhs === undefined || rhs === undefined) return Number(lhs === undefined) - Number(rhs === undefined);
      return (lhs - rhs) * direction;
    });
    const current = [...group.querySelectorAll('.asset')];
    if (ordered.some((row, index) => row !== current[index])) {
      group.append(...ordered);
      if (focus && group.contains(focus)) focus.focus({ preventScroll: true });
    }
  }
}
const watchDisplay = mountWatchlist(watchGroups, () => {
  sortDirection = 'original';
  preferences.setItem('watch-sort-direction', sortDirection);
  renderWatchQuotes();
  void refreshWatchQuotes();
}, { searchCatalog: searchWatchMarkets, rowFor });
for (const header of headers) {
  header.addEventListener('click', () => {
    const field = header.dataset.watchSort as typeof sortField;
    sortDirection = field !== sortField || sortDirection === 'original' ? 'ascending'
      : sortDirection === 'ascending' ? 'descending' : 'original';
    sortField = field;
    preferences.setItem('watch-sort-field', sortField);
    preferences.setItem('watch-sort-direction', sortDirection);
    sortWatchlist();
  });
}

document.addEventListener('keydown', event => {
  const { key, target } = event;
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(key) || event.defaultPrevented || event.isComposing ||
      event.ctrlKey || event.altKey || event.metaKey || !(target instanceof Element) ||
      document.querySelector('dialog[open], [popover]:popover-open') ||
      target.closest('input, select, textarea, [contenteditable]')) return;

  const focusedRow = target.closest<HTMLButtonElement>('#watchlist .asset');
  if (!focusedRow) {
    if (target !== document.body && !chartHost.contains(target)) return;
    if (key === 'Home' || key === 'End' || target.closest('button, a') || chartHost.closest('[inert]') ||
        chartHost.classList.contains('drawing') || (key !== ' ' && (!get('object-toolbar').hidden || event.shiftKey))) return;
  }

  const rows = [...get('watchlist').querySelectorAll<HTMLButtonElement>('details[open]:not([hidden]) .asset:not([hidden], :disabled)')];
  if (!rows.length) return;
  const index = rows.findIndex(row => focusedRow ? row === focusedRow : row.dataset.instrument === activeInstrument());
  const backwards = key === 'ArrowUp' || (key === ' ' && event.shiftKey);
  const next = key === 'Home' ? rows[0] : key === 'End' ? rows.at(-1)!
    : index < 0 ? (backwards ? rows.at(-1)! : rows[0])
    : rows[(index + (backwards ? -1 : 1) + rows.length) % rows.length];
  const instrument = next.dataset.instrument;
  if (!isWatchInstrument(instrument)) return;
  event.preventDefault();
  if (focusedRow) {
    next.focus();
    next.click();
  } else selectMarket(instrument);
});

function currentWatchQuote(instrument: Instrument): Quote | undefined {
  const quote = lastQuotes.get(instrument);
  if (quote?.timestamp === dailySessionStart()) return quote;
}

function activeDailyQuote(): Quote | undefined {
  if (remoteSource(source) && interval === '1d' && !liveError && lastVerified !== undefined && quoteCells.has(activeInstrument())) {
    return dailyCandleQuote(symbol, lastBar);
  }
}

function updateDailyWatchQuote(): void {
  const quote = activeDailyQuote();
  if (!quote) return;
  const instrument = activeInstrument();
  const previous = currentWatchQuote(instrument);
  if (previous?.price === quote.price && previous.change === quote.change) return;
  lastQuotes.set(instrument, quote);
  renderWatchQuote(instrument);
  if (sortDirection !== 'original' && sortField !== 'symbol') sortWatchlist();
}

function renderWatchQuote(instrument: Instrument): void {
  const cells = quoteCells.get(instrument)!;
  const quote = currentWatchQuote(instrument);
  const [feed, ticker] = instrumentParts(instrument);
  const digits = instrumentPrecision(ticker, feed);
  const format = digits === 2 ? watchPrice : priceFormat(digits);
  const signed = (value: number, formatter: Intl.NumberFormat) => `${value > 0 ? '+' : ''}${formatter.format(value)}`;
  const exact = { price: quote ? format.format(quote.price) : '—', change: quote ? signed(quote.change,format) : '—',
    percent: quote ? `${signed(quote.percent,watchPrice)}%` : '—' };
  const display = watchDisplay();
  const short = { price:exact.price,
    change: quote && display.compact && Math.abs(quote.change) >= 10_000 ? watchCompact.format(quote.change) : exact.change,
    percent: quote && display.compact && Math.abs(quote.percent) >= 10_000 ? `${watchCompact.format(quote.percent)}%` : exact.percent };
  const values = {price:cells.last,change:cells.change,percent:cells.percent};
  for (const column of ['price','change','percent'] as const) {
    const cell = values[column];
    cell.title = quote ? exact[column] : '';
    if (exact[column] === short[column]) cell.textContent = exact[column];
    else {
      const abbreviated = document.createElement('span');
      abbreviated.className = 'asset-value-compact';
      abbreviated.textContent = short[column];
      const precise = document.createElement('span');
      precise.className = 'asset-value-exact';
      precise.textContent = exact[column];
      cell.replaceChildren(abbreviated,precise);
    }
  }
  const names = {price:uiText('Цена'),change:uiText('Изменение'),percent:uiText('Изменение, %')};
  const row = watchRows.get(instrument)!;
  if (quote && display.columns.length) row.setAttribute('aria-description',display.columns.map(column => `${names[column]} ${exact[column]}`).join(' · '));
  else row.removeAttribute('aria-description');
  for (const cell of [cells.change, cells.percent]) {
    cell.className = !quote || quote.change === 0 ? 'asset-change' : quote.change > 0 ? 'asset-change up' : 'asset-change down';
  }
}

function renderWatchQuotes(): void {
  for (const instrument of quoteCells.keys()) renderWatchQuote(instrument);
  sortWatchlist();
}

function visibleWatchlist() {
  return !document.hidden && !get('watchlist-panel').hidden && get('sidebar-toggle').getAttribute('aria-expanded')==='true';
}
async function refreshWatchQuotes(): Promise<void> {
  clearTimeout(watchTimer);
  if (quoteRunning) {quoteAgain=true;return;}
  quoteRunning=true;
  try { await readWatchQuotes(); }
  finally {
    quoteRunning=false;
    const delay=quoteAgain?0:visibleWatchlist()?30000:Math.max(1000,backgroundDue-Date.now());
    quoteAgain=false;
    watchTimer=setTimeout(()=>void refreshWatchQuotes(),delay);
  }
}
async function readWatchQuotes() {
  const visible=visibleWatchlist();
  const background=Date.now()>=backgroundDue;
  if (background) backgroundDue=Date.now()+120000;
  const byFeed = new Map<Source, SymbolName[]>();
  const requested = new Set<Instrument>();
  for (const row of [...watchGroups.values()].flat()) {
    const instrument = row.dataset.instrument;
    if (row.hidden || !isWatchInstrument(instrument) || requested.has(instrument)) continue;
    const [feed, ticker] = instrumentParts(instrument);
    if (!remoteSource(feed)) continue;
    requested.add(instrument);
    if (!background && (!visible || !row.closest('details')?.open)) continue;
    const symbols = byFeed.get(feed) ?? [];
    symbols.push(ticker);
    byFeed.set(feed, symbols);
  }
  for (const instrument of lastQuotes.keys()) {
    if (!requested.has(instrument) || !currentWatchQuote(instrument)) {
      lastQuotes.delete(instrument);
      renderWatchQuote(instrument);
    }
  }
  const before = new Map(lastQuotes);
  const counts = await Promise.all([...byFeed].map(async ([feed, symbols]) => {
    let quotes: Quote[];
    try { quotes = await api.quotes(symbols, feed); }
    catch { return 0; }
    if (quoteAgain) {backgroundDue=0;return 0;}
    const day = dailySessionStart();
    let updated = 0;
    for (const quote of quotes) {
      const instrument: Instrument = `${feed}:${quote.symbol}`;
      if (!requested.has(instrument) || quote.timestamp !== day) continue;
      updated++;
      // A candle update that arrived during the request is newer than its snapshot.
      if (!currentWatchQuote(instrument) || before.get(instrument) === lastQuotes.get(instrument)) lastQuotes.set(instrument, quote);
      renderWatchQuote(instrument);
    }
    updateDailyWatchQuote();
    sortWatchlist();
    return updated;
  }));
  if (quoteAgain) {backgroundDue=0;return;}
  const polled=[...byFeed.values()].reduce((total,list)=>total+list.length,0);
  const updated = counts.reduce((total, count) => total + count, 0);
  refreshBrowserTitle();
  const available = [...requested].filter(instrument => currentWatchQuote(instrument)).length;
  watchStatus.hidden = updated === polled && available===requested.size;
  watchStatus.textContent = !available ? uiText('Котировки недоступны.')
    : updated < polled && available===requested.size ? uiText('Показаны последние доступные котировки.') : uiText('Часть котировок недоступна.');
  sortWatchlist();
}
let watchVisible=false;
function onWatchVisibility() {
  const visible=visibleWatchlist();
  if (visible && !watchVisible) void refreshWatchQuotes();
  watchVisible=visible;
}
document.addEventListener('visibilitychange',onWatchVisibility);
const watchObserver=new MutationObserver(onWatchVisibility);
watchObserver.observe(get('watchlist-panel'),{attributes:true,attributeFilter:['hidden']});
watchObserver.observe(get('sidebar-toggle'),{attributes:true,attributeFilter:['aria-expanded']});
get('watchlist-panel').addEventListener('toggle',event=>{
  const group=event.target;
  if (!(group instanceof HTMLDetailsElement)) return;
  if (!group.open) foldedGroups.add(group);
  else if (foldedGroups.delete(group) && visibleWatchlist()) void refreshWatchQuotes();
},true);

const sidebar = mountSidebar(document.querySelector<HTMLElement>('.workspace')!);
mountCompactHeader(headerLayout);
mountChartShortcuts();
mountFavoriteToolbar();
function searchMarkets(): Instrument[] {
  const futures = [...new Set([...SYMBOLS,...catalog.keys(),...addedContracts.keys()])];
  const choices = (feed: Source): Instrument[] => {
    const symbols = isSpotSource(feed) ? [...spotSymbols(feed)] : feed === 'binance' ? futures : Object.keys(DETAILS).filter(isKnownSymbol);
    return [...new Set([...SYMBOLS.filter(ticker => symbols.includes(ticker)),...symbols])].map((ticker): Instrument => `${feed}:${ticker}`);
  };
  const feeds = new Set<Source>([source, 'binance', ...SPOT_SOURCES, 'demo', 'import']);
  return [...new Set([activeInstrument(), ...[...feeds].flatMap(choices)])];
}
async function loadSpotMarkets(feed: SpotSource): Promise<void> {
  const markets = await api.spotCatalog(feed);
  if (!markets?.length) return;
  spotListings.set(feed,markets);
  registerSpotMarkets(markets);
  if (feed === source) keepMarketMetadata(activeInstrument());
}
async function loadSearchMarkets(updated?: () => void): Promise<void> {
  const catalogs = [
    searchCatalog().then(() => registerContracts([...catalog.values()])),
    ...SPOT_SOURCES.map(loadSpotMarkets)
  ];
  await Promise.allSettled(catalogs.map(request => request.then(updated)));
}
async function searchWatchMarkets(): Promise<readonly Instrument[]> {
  await loadSearchMarkets();
  return searchMarkets().filter(instrument => remoteSource(instrumentParts(instrument)[0]));
}
function returnToLatest(): void {
  if (pendingInterval) chartHost.classList.remove('loading');
  if (pendingInterval) intervalLoads.cancel();
  pendingInterval = undefined;
  holdingHistoricalView = false;
  unrestoredViewport = undefined;
  tabViewports()?.delete(viewportKey());
  releaseHistoricalAxisWidth();
  if (historyQuotes || !haveBars) {
    updateView('latest');
    return;
  }
  if (liveError) reconnectLive?.();
  chart.scrollToRealTime();
}

const chartControls = mountChartControls(chart, () => haveBars, selectMarket, selectInterval, searchMarkets, loadSearchMarkets, activeInstrument, returnToLatest, changeView);
const alerts=mountAlerts(platform.priceAlerts,chart,chartHost,activeInstrument,()=>interval,searchMarkets,loadSearchMarkets,async instrument=>{
  const [feed,ticker]=instrument.split(':');
  if (feed==='binance'&&!isKnownSymbol(ticker)) {
    await searchCatalog();
    registerContracts([...catalog.values()]);
    if (!isKnownSymbol(ticker)) throw Error(uiText('Контракт недоступен. Проверьте подключение к Binance.'));
  }
  if (activeInstrument()!==instrument) applyMarket(instrument);
},keepMarketMetadata);
dismissChartMenu = mountChartMenu({
  copyPrice: platform.copyPrice,
  createAlert:alerts.create,drawingAlert:alerts.onDrawing,
  chart, host:chartHost, drawings, paper:paperOrders, isReady:() => haveBars, reset:chartControls.resetView,
  openObjects:sidebar.openObjects, openSettings:appearance.open, interval:() => interval,
  readPreset:() => ({type:chartControls.type(),appearance:appearance.settings,indicators:indicators.snapshot()}),
  applyPreset:preset => {
    chartControls.applyChartType(preset.type);
    appearance.restore(preset.appearance);
    indicators.restore(preset.indicators);
    tabs?.sync();
  },
  removeIndicators:() => indicators.restore([]),
  formatPrice:value => price.format(value),
  formatTime:timestamp => `${chartDate.format(timestamp)} ${time.format(timestamp)}`,
  report:error => report(error instanceof Error ? error.message : String(error))
});


get('latest').addEventListener('click', () => changeView(returnToLatest));
window.addEventListener('online', () => reconnectLive?.());
historyButton.addEventListener('click', () => doAction((async () => {
  if (download) {
    download.cancelled = true;
    historyButton.disabled = true;
    return;
  }
  if (source !== 'binance') return;
  const session = { cancelled: false };
  download = session;
  const request = { instrument: activeInstrument(), interval };
  const label = `${symbol} ${intervalLabel(interval)}`;
  historyButton.textContent = uiText('Приостановить загрузку');
  progress.hidden = false;
  progress.textContent = uiPhrase`Загружаются данные ${label}`;
  try {
    while (!session.cancelled) {
      const result = await api.backfill(request);
      progress.textContent = result.done
        ? uiPhrase`${label} · история сохранена начиная с ${date.format(result.before)}`
        : uiPhrase`${label} · сохранены данные начиная с ${date.format(result.before)}`;
      if (result.done) return;
      await new Promise(resolve => setTimeout(resolve, 650));
    }
    progress.textContent = uiPhrase`${label} · загрузка приостановлена`;
  } catch (error) {
    progress.textContent = uiPhrase`${label} · загрузка приостановлена`;
    throw error;
  } finally {
    download = undefined;
    historyButton.disabled = false;
    historyButton.hidden = source !== 'binance';
    historyButton.textContent = uiText('Загрузить историю');
  }
})()));
importButton.addEventListener('click', () => doAction((async () => {
  if (!isKnownSymbol(symbol)) throw new Error(uiText('Для импорта CSV выберите тикер из локального списка.'));
  importButton.disabled = true;
  const originTab = historyKey();
  const originGeneration = generation;
  const request = { instrument: activeInstrument(), interval };
  try {
    const result = await api.importCsv(request);
    if (!result || originTab !== historyKey() || originGeneration !== generation) return;
    rememberViewport();
    source = 'import';
    updateView();
  } finally {
    importButton.disabled = false;
  }
})()));

new ResizeObserver(() => chart.resize()).observe(get('chart'));
let tooltipTop = 0;
new ResizeObserver(() => {
  const top = ohlc.hidden ? 8 : Math.ceil(ohlc.offsetTop + ohlc.offsetHeight + 5);
  if (top === tooltipTop) return;
  tooltipTop = top;
  chart.setStyles({ candle: { tooltip: { offsetTop: top } } });
}).observe(ohlc);
function readPanel():PanelView {
  return { symbol, interval, source, type:chartControls.type(), indicators:indicators.snapshot(), zoom:chart.getBarSpace().bar };
}
function applyPanel(view:PanelView, viewport?:Viewport, page?:Page) {
  source=view.source;
  symbol=view.symbol;
  interval=view.interval;
  if (viewport) rememberViewport(viewport);
  transferredPage=page;
  updateView(undefined,()=>{
    chart.scrollByDistance(0);
    priceAxis()?.setAutoCalcTickFlag(true);
    chartControls.setChartType(view.type);
    indicators.restore(view.indicators);
    restoreIndicatorRanges(chart);
    chart.setBarSpace(view.zoom);
  });
  if (isSpotSource(source) && !spotListings.has(source)) void loadSpotMarkets(source).catch(()=>undefined);
}
split=mountSplitScreen({
  mirrorAlerts:alerts.mirror,
  primary:chart, content:chartHost.parentElement!, api, settings:()=>appearance.settings, periods, drawings,
  nextId:()=>++liveId, precision:view=>appearance.settings.precision==='auto'
    ? instrumentPrecision(view.symbol,view.source) : appearance.settings.precision,
  read:readPanel, apply:applyPanel, persist:()=>tabs?.sync(), remember:rememberViewport, capture:captureViewport,
  cache:(index,view,value)=>{
    if (!tabs) return;
    const key=tabs.id()+(index?':'+index:'');
    const market=view.source+':'+view.symbol+':'+view.interval;
    if (value) rememberViewport(value,key,market);
    return viewportByTab.get(key)?.get(market);
  },
  highlight:bar=>{
    inspectedTime=bar?.timestamp;
    const index=bar?inspectedIndex(chart.getDataList()):-1;
    indicators.inspect(index>=0?index:undefined);
    showOhlc(bar??lastBar);
  },
  page:()=>haveBars && !historyQuotes && !liveError
    ? {bars:chart.getDataList().slice() as Page['bars'],more:true} : undefined
});
drawings.onStored=()=>split?.refreshDrawings();
tabs = mountChartTabs(
  () => ({ ...readPanel(), ...split?.snapshot() }),
  view => { split!.restore(view); applyPanel(view); },
  chartControls.chooseForNewTab,
  id => {
    for(let i=0;i<16;i++){
      const key=i?id+':'+i:id;
      navigationHistory.forget(key);
      viewportByTab.delete(key);
    }
  },
  rememberViewport
);
get('chart-type').addEventListener('change', () => tabs?.sync());
tabs.start(loginMarket);
if (webSession) {
  // Mobile browsers often suspend the page without dispatching beforeunload.
  const checkpoint = () => {
    if(document.documentElement.hasAttribute("data-sync-reload"))return;
    try {
      rememberViewport();
      tabs?.sync(); // also captures inactive panels before serializing
      preferences.setItem(webViewKey,encodeViews(viewportByTab));
    } catch (error) { console.warn('Could not save chart viewport',error); }
  };
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) checkpoint(); });
  window.addEventListener('pagehide',checkpoint);
}
mountLanguageMenu(async()=>{
  await drawings.whenIdle();
  rememberViewport();
  tabs?.sync();
  sessionStorage.setItem(languageViewportKey,encodeViews(viewportByTab));
});
watchVisible=visibleWatchlist();
mountNamedWorkspaces(tabs);
renderWatchQuotes();
void refreshWatchQuotes();
}
