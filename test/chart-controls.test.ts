import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { Chart } from 'klinecharts';
import { mountChartControls } from '../src/chart-controls.mts';
import { mountChartWheel } from '../src/chart-wheel.mts';
import { appLanguage, useUiLanguage } from '../src/i18n.ts';
import type { Instrument } from '../src/model.ts';

class TestElement extends EventTarget {
  children: TestElement[] = [];
  elements: Record<string, TestElement> = {};
  dataset: Record<string,string> = {};
  open = false;
  value = '';
  textContent = '';
  attributes: Record<string, string> = {};
  selection: [number, number] = [0, 0];
  clientWidth = 600;
  editable = false;
  classList = { toggle() {} };

  closest() { return this.editable ? this : null; }
  contains(element: TestElement) { return this === element; }
  querySelector(selector: string) { return this.elements[selector] ?? null; }
  querySelectorAll(selector: string) { return Object.entries(this.elements).filter(([key])=>key.startsWith(selector)).map(([,value])=>value); }
  replaceChildren() { this.children = []; }
  append(...elements: TestElement[]) { this.children.push(...elements); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  removeAttribute(name: string) { delete this.attributes[name]; }
  focus() {}
  setSelectionRange(start: number, end: number) { this.selection = [start, end]; }
}

function harness(t: TestContext, loadMarkets: (updated: () => void) => Promise<void> = async () => {}) {
  const previousLanguage = appLanguage;
  useUiLanguage('ru');
  t.after(() => useUiLanguage(previousLanguage));
  const doc = new TestElement();
  const plot = new TestElement();
  const volume = new TestElement();
  const timeScale = new TestElement();
  const priceScale = new TestElement();
  const chartBody = new TestElement();
  const picker = new TestElement();
  const intervals = new TestElement();
  intervals.elements = Object.fromEntries(['input','strong','.tf-edit','.tf-input button','.tf-options'].map(k=>[k,new TestElement()]));
  intervals.elements.details = new TestElement();
  intervals.elements.details.elements=Object.fromEntries(['input','select','form','[role=status]'].map(k=>[k,new TestElement()]));
  const input = new TestElement();
  input.editable = true;
  const chartNavigation = new TestElement();
  const chartType = new TestElement();
  const tickerButton = new TestElement();
  const storage = new Map<string, string>();
  const styles: unknown[] = [];
  const distances: number[] = [];
  const panes = { candle_pane: plot, volume, x_axis_pane: timeScale };
  picker.elements = { h2: new TestElement(), input, '.picker-options': new TestElement(),
    '.picker-close': new TestElement(), form: new TestElement() };
  const filters = new TestElement();
  const exchange = new TestElement();
  const spot = Object.assign(new TestElement(),{dataset:{marketFilter:'spot'}});
  const local = Object.assign(new TestElement(),{dataset:{marketFilter:'local'}});
  filters.elements = {'[data-market-filter] spot':spot, '[data-market-filter] local':local};
  Object.assign(doc, {
    getElementById: (id: string) => ({ chart: chartBody, 'chart-navigation': chartNavigation, 'chart-type': chartType,
      'picker-market-filters':filters,'picker-exchange':exchange,'symbol-picker-button':tickerButton })[id] ?? new TestElement(),
    body:doc,
    createElement: (tag:string) => tag==='dialog' ? intervals : new TestElement(),
    activeElement: null,
    querySelector: (selector: string) => selector === '#quick-picker' || (selector === 'dialog[open]' && picker.open) ? picker : null
  });
  for (const [key, value] of Object.entries({ window: doc, document: doc, Element: TestElement, HTMLElement: TestElement,
    localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
    WheelEvent: { DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 } })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key));
  }
  const markets: Instrument[] = ['binance-spot:BTCUSDT','binance:BTCUSDT','binance:ETHUSDT','bybit-spot:BTCUSDT',
    'binance-spot:BNSOLUSDT','binance:SOLUSDT','binance-spot:SOLUSDT','demo:SOLUSDT','import:SOLUSDT'];
  const selected: Instrument[] = [];
  const controls = mountChartControls({
    getDom: (pane: keyof typeof panes) => panes[pane],
    setStyles: (style: unknown) => styles.push(style),
    scrollByDistance: (distance: number) => distances.push(distance)
  } as unknown as Chart, () => true, instrument => selected.push(instrument), assert.fail,
  () => markets, loadMarkets, () => 'binance:SOLUSDT');
  return { doc, chartBody, plot, volume, timeScale, priceScale, picker, input, distances, chartType, storage, styles, exchange, spot,
    local, tickerButton, controls, selected, markets, intervals, options:picker.elements['.picker-options'] };
}

function gesture(target: TestElement, eventTarget: TestElement, name: string, values: Record<string, unknown>) {
  const event = new Event(name, { cancelable: true });
  Object.assign(event, values);
  Object.defineProperty(event, 'target', { value: eventTarget });
  target.dispatchEvent(event);
  return event;
}

test('comma opens the unfiltered interval picker when the user is not editing', t => {
  const { doc, intervals, input, plot } = harness(t);
  const edited = gesture(doc, input, 'keydown', { key: ',' });
  assert.equal(edited.defaultPrevented, false);
  assert.equal(intervals.open, false);
  const opened = gesture(doc, plot, 'keydown', { key: ',' });
  assert.equal(opened.defaultPrevented, true);
  assert.equal(intervals.open, true);
  assert.equal(intervals.elements.input.value, '');
  assert.equal(intervals.elements.strong.textContent, 'Изменить интервал');
  assert.equal(intervals.elements['.tf-options'].children.filter(el=>el.children.length).flatMap(el=>el.children).length,18);
});

test('Russian input opens and filters symbol search', t => {
  const { doc, picker, input, plot } = harness(t);
  assert.equal(gesture(doc, plot, 'keydown', { key: 'Э' }).defaultPrevented, true);
  assert.equal(input.value, 'Э');
  const [row] = picker.elements['.picker-options'].children;
  assert.equal(row.children[0].textContent, 'ETHUSDT.P');
  assert.match(row.children[1].textContent, /Бессрочный фьючерс · Эфириум/);
});

test('market search distinguishes BTC across exchanges and filters by spot or exchange',t => {
  const {doc,plot,picker,input,exchange,spot} = harness(t);
  gesture(doc,plot,'keydown',{key:'B'});
  const instruments = () => picker.elements['.picker-options'].children.map(row=>row.dataset.instrument);
  input.value = 'BTCUSDT';
  input.dispatchEvent(new Event('input'));
  assert.deepEqual(instruments(),['binance-spot:BTCUSDT','binance:BTCUSDT','bybit-spot:BTCUSDT']);
  spot.dispatchEvent(new Event('click'));
  assert.deepEqual(instruments(),['binance-spot:BTCUSDT','bybit-spot:BTCUSDT']);
  exchange.value = 'bybit-spot';
  exchange.dispatchEvent(new Event('change'));
  assert.deepEqual(instruments(),['bybit-spot:BTCUSDT']);
});

test('opening the ticker shows its exact listings with no typing and selects the query for replacement', t => {
  const { tickerButton, input, options, selected } = harness(t);
  tickerButton.dispatchEvent(new Event('click'));
  assert.equal(input.value, 'SOLUSDT');
  assert.deepEqual(input.selection, [0, 7]);
  assert.deepEqual(options.children.map(row => row.dataset.instrument), ['binance:SOLUSDT','binance-spot:SOLUSDT','demo:SOLUSDT','import:SOLUSDT']);
  assert.equal(options.children[0].attributes['aria-selected'], 'true');
  options.children[1].dispatchEvent(new Event('click'));
  assert.deepEqual(selected, ['binance-spot:SOLUSDT']);
});

test('typing keeps exact coin matches above substring matches and the local filter exposes both sources', t => {
  const { tickerButton, input, options, local } = harness(t);
  tickerButton.dispatchEvent(new Event('click'));
  input.value = 'SOL';
  input.dispatchEvent(new Event('input'));
  assert.equal(options.children.at(-1)?.dataset.instrument, 'binance-spot:BNSOLUSDT');
  local.dispatchEvent(new Event('click'));
  assert.deepEqual(options.children.map(row => row.dataset.instrument), ['demo:SOLUSDT', 'import:SOLUSDT']);
  input.value = 'ETH';
  input.dispatchEvent(new Event('input'));
  assert.equal(options.children[0].textContent, 'Ничего не найдено');
});

test('new tabs offer recent listings and accept catalog updates while other requests are pending', t => {
  let update: () => void = () => assert.fail('No catalog request made');
  const { controls, input, options, markets, storage } = harness(t, callback => new Promise(() => { update = callback; }));
  controls.rememberMarket('binance:SOLUSDT');
  controls.rememberMarket('bybit-spot:BTCUSDT');
  controls.chooseForNewTab(assert.fail);
  assert.equal(input.value, '');
  assert.deepEqual(JSON.parse(storage.get('recent-chart-markets')!), ['bybit-spot:BTCUSDT','binance:SOLUSDT']);
  assert.equal(options.children[0].dataset.instrument, 'bybit-spot:BTCUSDT');
  markets.push('okx-spot:SOLUSDT');
  update();
  assert.ok(options.children.some(row => row.dataset.instrument === 'okx-spot:SOLUSDT'));
  assert.equal(options.children[0].attributes['aria-selected'], 'true');
});

for (const [paneId,mode,delta] of [['candle_pane',0,100],['volume',1,3],['pane-rsi',2,1]] as const) {
  test('wheel scales only the hovered '+paneId+' around its center in both directions', t => {
    harness(t);
    const host=new TestElement();
    const scale=Object.assign(new TestElement(),{
      dataset:paneId==='candle_pane'?{priceScale:'right'}:{indicatorScale:paneId},
      closest(selector:string){ return selector.includes('data-price-scale') ? this : null; }
    });
    let range={from:20,to:120,range:100};
    let paints=0;
    const axis={
      scrollZoomEnabled:true, getRange:()=>range, setRange:(r:typeof range)=>{range=r;},
      valueToRealValue:(v:number)=>v, realValueToDisplayValue:(v:number)=>v
    };
    mountChartWheel({
      getDataList:()=>[{}],resize:()=>paints++,
      getYAxes:(q:{paneId:string})=>q.paneId===paneId?[axis]:[]
    } as unknown as Chart,host,()=>true);
    const wheel=(deltaY:number,deltaX=0)=>gesture(host,scale,'wheel',{deltaX,deltaY,deltaMode:mode});
    assert.equal(wheel(delta).defaultPrevented,true);
    assert.ok(Math.abs(range.range-112)<1e-8);
    assert.equal((range.from+range.to)/2,70);
    assert.equal(wheel(-delta).defaultPrevented,true);
    assert.ok(Math.abs(range.range-100)<1e-8);
    assert.equal(wheel(delta,delta*2).defaultPrevented,false);
    axis.scrollZoomEnabled=false;
    assert.equal(wheel(delta).defaultPrevented,false);
    assert.equal(paints,2);
  });
}

test('Shift+wheel pans plot and time panes while leaving zoom gestures alone', t => {
  const { chartBody, plot, volume, timeScale, priceScale, picker, distances } = harness(t);
  const wheel = (target: TestElement, values: Record<string, unknown>) =>
    gesture(chartBody, target, 'wheel', { deltaX: 0, deltaY: 120, deltaMode: 0, ...values });
  assert.equal(wheel(plot, {}).defaultPrevented, false);
  assert.equal(wheel(plot, { ctrlKey: true }).defaultPrevented, false);
  assert.equal(wheel(priceScale, { shiftKey: true }).defaultPrevented, false);
  assert.equal(wheel(plot, { shiftKey: true }).defaultPrevented, true);
  assert.equal(wheel(volume, { shiftKey: true, deltaX: -60, deltaY: 0 }).defaultPrevented, true);
  assert.equal(wheel(timeScale, { shiftKey: true, deltaY: 3, deltaMode: 1 }).defaultPrevented, true);
  picker.open = true;
  assert.equal(wheel(plot, { shiftKey: true }).defaultPrevented, false);
  assert.deepEqual(distances, [-120, 60, -96]);
});

test('typing a ticker opens symbol search with the typed letter and preserves editable fields', t => {
  const { doc, picker, input, plot } = harness(t);
  for (const [target, keys] of [[input, { key: 'b' }], [plot, { key: 'b', ctrlKey: true }], [plot, { key: 'b', isComposing: true }]] as const) {
    assert.equal(gesture(doc, target, 'keydown', keys).defaultPrevented, false);
    assert.equal(picker.open, false);
  }
  assert.equal(gesture(doc, plot, 'keydown', { key: 'B', shiftKey: true }).defaultPrevented, true);
  assert.equal(picker.open, true);
  assert.equal(input.value, 'B');
  assert.equal(picker.elements.h2.textContent, 'Поиск инструментов');
  assert.equal(picker.elements['.picker-options'].children[0].children[0].textContent, 'BTCUSDT');
});

test('chart type transitions preserve the chosen presentation and distinguish line and area', t => {
  const { chartType, storage, styles } = harness(t);
  assert.equal(chartType.value, 'candlestick');
  for (const value of ['ohlc', 'line', 'area']) {
    chartType.value = value;
    chartType.dispatchEvent(new Event('change'));
    assert.equal(storage.get('chart-type'), value);
  }
  const [candle, ohlc, line, area] = styles as Array<{ candle: { type: string; area?: { backgroundColor: unknown } } }>;
  assert.equal(candle.candle.type, 'candle_solid');
  assert.equal(ohlc.candle.type, 'ohlc');
  assert.equal(line.candle.type, 'area');
  assert.equal(area.candle.type, 'area');
  assert.notDeepEqual(line.candle.area?.backgroundColor, area.candle.area?.backgroundColor);
});
