import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const electron = process.argv[2] ?? createRequire(import.meta.url)('electron');
const temp = resolve(tmpdir());
const profile = await mkdtemp(join(temp, 'analogue-smoke-'));
const fixture = join(profile, 'test-candles.csv');
const testingIntervals = process.env.ANALOGUE_SMOKE_INTERVAL_VIEWPORT === '1';
const testingToolsLanguage = process.env.ANALOGUE_SMOKE_TOOL_GROUPS_LANGUAGE === '1';
await writeFile(fixture, [
  'timestamp,open,high,low,close,volume',
  ...(testingIntervals ? Array.from({length: 240}, (_, index) => `${Date.UTC(2025,0,1)+index*300_000},101,106,99,104,20`) : [
    '2025-01-01T00:00:00Z,101,106,99,104,20',
    '2025-01-01T00:05:00Z,104,108,102,106,35',
    '2025-01-01T00:10:00Z,106,109,103,107,45'
  ])
].join('\n'));
let app;
let socket;
let calls = new Map();
let sequence = 0;
const messages = [];

async function until(check, description) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}. ${messages.slice(-5).join(' | ')}`);
}

async function launch() {
  const args = process.argv[2] ? [] : [process.cwd()];
  app = spawn(electron, [...args, `--user-data-dir=${profile}`, '--remote-debugging-port=0',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion'], {
    env: { ...process.env, ANALOGUE_SMOKE_MODE: '1', ANALOGUE_SMOKE_CSV: fixture },
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let diagnostics = '';
  app.stderr.on('data', chunk => { diagnostics += chunk; });
  const debuggerPort = await until(async () => {
    if (app.exitCode !== null) throw new Error(`Electron quit early (exit ${app.exitCode}). ${diagnostics}`);
    try { return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]; }
    catch { return undefined; }
  }, 'the Electron debugger');
  const target = await until(async () => {
    const response = await fetch(`http://127.0.0.1:${debuggerPort}/json/list`);
    return (await response.json()).find(page => page.url === 'analogue://workspace/index.html');
  }, 'the chart window');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await Promise.race([once(socket, 'open'), once(socket, 'error').then(([event]) => { throw event.error; })]);
  socket.addEventListener('message', message => {
    const payload = JSON.parse(message.data);
    if (payload.method === 'Log.entryAdded') messages.push(payload.params.entry.text);
    if (payload.method === 'Runtime.exceptionThrown') messages.push(payload.params.exceptionDetails.exception?.description ?? payload.params.exceptionDetails.text);
    const callback = calls.get(payload.id);
    if (callback) {
      calls.delete(payload.id);
      clearTimeout(callback.timeout);
      if (payload.error) callback.reject(new Error(payload.error.message));
      else callback.resolve(payload.result);
    }
  });
  if (!testingToolsLanguage) {
    await until(()=>evaluate("location.href==='analogue://workspace/index.html' && !!document.querySelector('#tool-groups')"),'workspace before language setup');
    const reload = await evaluate(`(() => {
      if (localStorage.getItem('market-lens-language')==='ru') return false;
      localStorage.setItem('market-lens-language','ru');
      setTimeout(()=>location.reload(),0);
      return true;
    })()`);
    if (reload) await until(()=>evaluate("document.documentElement?.lang === 'ru' && !!document.querySelector('#tool-groups')"),'Russian smoke-test interface');
  }
}

function send(method, params = {}) {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      calls.delete(id);
      reject(new Error(`DevTools did not answer ${method}. ${messages.slice(-5).join(' | ')}`));
    }, 12000);
    calls.set(id, { resolve, reject, timeout });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const reply = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
  return reply.result.value;
}

async function clickTool(tool) {
  await evaluate(`(() => {
    const favorite = document.querySelector('#favorites [data-tool="${tool}"]');
    if (favorite) favorite.click();
    else {
      document.querySelector('#tools-menu-button').click();
      document.querySelector('#tools-list [data-tool="${tool}"]').click();
    }
  })()`);
}
async function typeInterval(value) {
  await sendKey(value[0], {}, '#chart');
  assert.equal(await evaluate("document.activeElement.matches('#interval-picker input') && document.activeElement.value"),value[0]);
  if(value.length>1) await send('Input.insertText',{text:value.slice(1)});
  assert.equal(await evaluate("document.querySelector('#interval-picker input').value"),value);
  await sendKey('Enter',{},'#interval-picker input');
  await waitForChart();
}

async function exercisePicker() {
  const shot=async name=>{
    if(!process.env.ANALOGUE_SMOKE_SHOTS) return;
    await delay(200);
    const {data}=await send('Page.captureScreenshot');
    await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,name+'.png'),Buffer.from(data,'base64'));
  };
  const toolbar=()=>evaluate("[...document.querySelectorAll('#intervals button')].map(b=>b.dataset.interval)");
  const click=selector=>evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
  const current=()=>evaluate("document.querySelector('#intervals [aria-pressed=true]').dataset.interval");
  const open='#interval-picker-button';
  await waitForChart();
  const original=['1m','5m','15m','1h','4h','1d','1w','1M'];
  assert.deepEqual(await toolbar(),original);
  await click(open);
  await shot('menu');
  assert.equal(await evaluate("document.querySelectorAll('#interval-picker .tf-cell').length"),18);
  assert.equal(await evaluate("document.querySelector('#interval-picker').getBoundingClientRect().top>document.querySelector('#interval-picker-button').getBoundingClientRect().bottom"),true);
  await click('#interval-picker [data-pin="30m"]');
  assert.equal(await current(),'5m');
  assert.ok((await toolbar()).includes('30m'));
  await click('#interval-picker [data-interval="2h"]');
  await waitForChart();
  assert.equal(await current(),'2h');
  assert.equal((await toolbar()).at(-1),'2h');
  console.log('PASS grid, stars, 2h outside favorites');
  await evaluate("document.querySelector('#chart').focus()");
  for (const digit of ['1','0']) {
    const key={code:'Digit'+digit,key:digit,windowsVirtualKeyCode:digit.charCodeAt(0)};
    await send('Input.dispatchKeyEvent',{type:'keyDown',...key,text:digit});
    await send('Input.dispatchKeyEvent',{type:'keyUp',...key});
  }
  assert.equal(await evaluate("document.activeElement.value"),'10');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.tf-row [data-interval]')].map(b=>b.dataset.interval)"),['10m','10h','10d','10w','10M']);
  await shot('keyboard');
  await sendKey('Enter',{},'#interval-picker input');
  await waitForChart();
  assert.equal(await current(),'10m');
  assert.ok(!(await toolbar()).includes('2h'));
  await typeInterval('30');
  assert.equal(await current(),'30m');
  await shot('30m');
  await shutDown();
  await launch();
  await waitForChart();
  assert.equal(await current(),'30m');
  assert.equal((await toolbar()).filter(k=>k==='30m').length,1);
  await click(open);
  assert.equal(await evaluate("document.querySelector('#interval-picker [data-pin=\\\"30m\\\"]').ariaPressed"),'true');
  await click('#interval-picker [data-pin="30m"]');
  await click('#interval-picker [data-interval="1m"]');
  await waitForChart();
  assert.deepEqual(await toolbar(),original);
  console.log('PASS direct 10 and 30, restart, unpin, 1m');
  for(const [text,expected] of [['10mi','10m'],['2ч','2h'],['1M','1M'],['3M','3M'],['1н','1w'],['60','1h'],['5','5m']]) {
    await typeInterval(text);
    assert.equal(await current(),expected);
  }
  await sendKey('0',{},'#chart');
  assert.ok(await evaluate("document.querySelector('#interval-picker .tf-options').textContent.includes('недоступен')"));
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await until(()=>evaluate("!document.querySelector('#interval-picker').open"),'dismiss interval');
  assert.equal(await current(),'5m');
  console.log('PASS Russian/Latin aliases, calendar months, invalid input and Escape');
  await click(open);
  await click('.tf-edit');
  await click('.tf-options [data-interval="7m"]');
  await click('.tf-edit');
  await click('.tf-options [data-interval="7m"]');
  await waitForChart();
  assert.equal(await current(),'7m');
  await sendKey('2',{},'#chart');
  await sendKey('ArrowDown',{},'#interval-picker input');
  await sendKey('Enter',{},'#interval-picker input');
  await waitForChart();
  assert.equal(await current(),'2h');
  await click('#symbol-picker-button');
  await sendKey('3',{},'#picker-input');
  assert.ok(await evaluate("!document.querySelector('#interval-picker').open"));
  await click('#quick-picker .picker-close');
  console.log('PASS edit grid, arrow keys, focus guard');
  await click(open);
  await click('.tf-custom summary');
  const setCount=async n=>evaluate(`(()=>{
    const field=document.querySelector('.tf-custom input');
    field.value='${n}'; field.dispatchEvent(new Event('input'));
  })()`);
  await setCount(0);
  await click('.tf-custom button');
  assert.ok(await evaluate("document.querySelector('#interval-picker').open && document.querySelector('.tf-custom input').ariaInvalid==='true'"));
  await setCount(90);
  await shot('custom');
  await click('.tf-custom button');
  await waitForChart();
  assert.equal(await current(),'90m');
  await click(open);
  await click('.tf-options [data-pin="90m"]');
  await click('.tf-options [data-interval="5m"]');
  await waitForChart();
  await clickFrame('90m');
  await shot('90m');
  console.log('PASS custom form rejects zero, creates 90m, saves and reopens favorite');
  for(const [text,expected] of [['2ч 15м','135m'],['3д','3d'],['1:30','90m']]) {
    await typeInterval(text);
    assert.equal(await current(),expected);
  }
  await shutDown();
  await launch();
  await waitForChart();
  assert.equal(await current(),'90m');
  assert.equal((await toolbar()).filter(k=>k==='90m').length,1);
  await click(open);
  assert.equal(await evaluate("document.querySelectorAll('.tf-options [data-interval=\"90m\"]').length"),1);
  await click('.tf-edit');
  await click('.tf-options [data-interval="90m"]');
  await click('.tf-edit');
  await click('.tf-options [data-interval="5m"]');
  await waitForChart();
  assert.ok(!(await toolbar()).includes('90m'));
  console.log('PASS combined input, restart, no duplicate intervals, remove custom favorite');
  await click('#layout-button');
  await click('#layout-menu [data-layout=c11]');
  const pair=()=>evaluate("JSON.parse(localStorage.getItem('workspace-chart-tabs')).tabs[0].view.layout.panels.slice(0,2).map(p=>p.interval)");
  await typeInterval('90');
  assert.deepEqual(await pair(),['90m','5m']);
  await click('#layout-button');
  await click('#layout-menu [data-link=interval]');
  await click('#layout-button');
  await typeInterval('2ч15м');
  assert.deepEqual(await pair(),['135m','135m']);
  await until(()=>evaluate("document.querySelector('.other-chart .chart-legend')?.textContent && document.querySelector('.other-chart .panel-caption')?.textContent.includes('135м')"),'custom timeframe on second panel');
  await shot('linked');
  console.log('PASS independent and synchronized custom intervals in split view');
}
async function clickFrame(interval) {
  await evaluate(`Array.from(document.querySelectorAll('#intervals button')).find(button => button.dataset.interval === '${interval}').click()`);
  await waitForChart();
}
async function sendKey(key, options = {}, selector = 'body') {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent('keydown', {
    key: ${JSON.stringify(key)}, bubbles: true, cancelable: true, ...${JSON.stringify(options)}
  }))`);
}
async function chooseFromPicker(value) {
  await evaluate(`(() => {
    const input = document.querySelector('#picker-input');
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sendKey('Enter', {}, '#picker-input');
  await waitForChart();
}
async function waitForChart() {
  return until(async () => evaluate(`!!document.querySelector('#chart') &&
    !document.querySelector('#chart').classList.contains('loading') &&
    /смоделированные|simulated candles/.test(document.querySelector('#status')?.textContent ?? '') &&
    !!document.querySelector('#chart canvas') && document.querySelector('#quote').textContent !== '—'`), 'demo candles');
}

async function mouse(type, x, y, down = false, clickCount = 1) {
  await send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: down ? 1 : 0, clickCount });
}
async function point(x, y) {
  await mouse('mouseMoved', x, y);
  await mouse('mousePressed', x, y, true);
  await mouse('mouseReleased', x, y);
}
async function saved() { return evaluate("window.market.drawings('demo:BTCUSDT')"); }

async function middle(selector) {
  return evaluate(`(() => {
    const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  })()`);
}

async function dragSidebar(delta) {
  const { x, y } = await middle('#sidebar-divider');
  await mouse('mouseMoved', x, y);
  await mouse('mousePressed', x, y, true);
  await mouse('mouseMoved', x + Math.trunc(delta / 2), y, true);
  await mouse('mouseMoved', x + delta, y, true);
  await mouse('mouseReleased', x + delta, y);
}

const sidebarWidth = () => evaluate("Number(document.querySelector('#sidebar-divider').getAttribute('aria-valuenow'))");
const priceSlope = () => evaluate(`(() => {
  const labels = [...window.priceScaleLabels.values()].find(row => row.size >= 3);
  if (!labels) return 0;
  const ticks = [...labels.entries()].sort(([a], [b]) => a - b);
  const [firstY, firstPrice] = ticks[0];
  const [lastY, lastPrice] = ticks.at(-1);
  return Math.abs((lastPrice - firstPrice) / (lastY - firstY));
})()`);

async function watchPriceScaleLabels() {
  await evaluate(`(() => {
    const scale = document.querySelector('[data-price-scale=right]');
    const { clearRect, fillText } = CanvasRenderingContext2D.prototype;
    window.priceScaleLabels = new Map();
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (scale.contains(this.canvas)) window.priceScaleLabels.delete(this.canvas);
      return clearRect.apply(this, args);
    };
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) {
      const number = Number(String(text).replaceAll(' ', '').replace(',', '.'));
      if (scale.contains(this.canvas) && Number.isFinite(number)) {
        const row = window.priceScaleLabels.get(this.canvas) ?? new Map();
        row.set(y, number);
        window.priceScaleLabels.set(this.canvas, row);
      }
      return fillText.call(this, text, x, y, ...rest);
    };
  })()`);
}

async function wheelPriceScale(deltaY) {
  const { x, y } = await middle('[data-price-scale=right]');
  await mouse('mouseMoved', x, y);
  await evaluate('window.priceScaleLabels.clear()');
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
  return until(priceSlope, 'redrawn price scale labels');
}

async function shutDown() {
  if (app?.exitCode === null) {
    const closed = once(app, 'exit');
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ id: ++sequence, method: 'Browser.close' }));
      await Promise.race([closed, delay(3500, undefined, { ref: false })]);
    }
    if (app.exitCode === null) app.kill();
    await Promise.race([closed, delay(3000, undefined, { ref: false })]);
  }
  socket?.close();
  try { await rm(join(profile, 'DevToolsActivePort')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function exerciseMarkets() {
  const feeds = ['binance','binance-spot','bybit-spot','okx-spot'];
  const feedLabels = ['Binance Futures','Binance Spot','Bybit Spot','OKX Spot'];
  const selectedMarket = () => evaluate("document.querySelector('#chart-tabs [aria-selected=true]')?.dataset.instrument");
  async function waitMarket(feed, index) {
    try {
      await until(async () => await selectedMarket() === feed+':BTCUSDT' &&
        await evaluate(`document.querySelector('#market-type').textContent===${JSON.stringify(feedLabels[index])}
          && document.querySelector('#status').dataset.state==='online' && document.querySelector('#quote').textContent !== '—'`),feed+' chart');
    } catch (error) {
      const state = await evaluate(`({ market:document.querySelector('#market-type').textContent,
        status:document.querySelector('#status').textContent.trim(), quote:document.querySelector('#quote').textContent })`);
      throw new Error(`${error.message} Last chart status: ${JSON.stringify(state)}`, { cause: error });
    }
  }
  const drawingList = instrument => evaluate(`window.market.drawings(${JSON.stringify(instrument)})`);
  const drawLevel = async (instrument, fraction) => {
    await clickTool('level');
    const pointOnChart = await evaluate(`(() => {
      const rect=document.querySelector('#chart').getBoundingClientRect();
      return [Math.round(rect.left+rect.width*.4),Math.round(rect.top+rect.height*${fraction})];
    })()`);
    await point(...pointOnChart);
    return until(async () => (await drawingList(instrument))[0],instrument+' drawing saved');
  };
  await waitForChart();
  await evaluate("document.querySelector('#symbol-picker-button').click()");
  assert.equal(await evaluate("document.querySelector('#picker-input').value"), 'BTCUSDT');
  const exactBtcResults = () => evaluate(`Array.from(document.querySelectorAll('#picker-options [data-instrument$=":BTCUSDT"]'),row=>row.dataset.instrument)`);
  assert.deepEqual(await exactBtcResults(),
    ['demo:BTCUSDT',...feeds.map(feed=>feed+':BTCUSDT'),'import:BTCUSDT']);
  await evaluate("document.querySelector('[data-market-filter=future]').click()");
  assert.equal(await evaluate("document.querySelector('#picker-options [data-instrument] strong').textContent"),'BTCUSDT.P');
  await evaluate("document.querySelector('#picker-options [data-instrument]').click()");
  await waitMarket('binance',0);
  const futures = await drawLevel('binance:BTCUSDT',.32);
  const instruments = ['binance:BTCUSDT'];
  for (const [index,feed] of feeds.entries()) {
    if (!index) continue;
    await evaluate(`(()=>{document.querySelector('#new-chart-tab').click();
      document.querySelector('[data-market-filter=spot]').click();
      const exchange=document.querySelector('#picker-exchange'); exchange.value=${JSON.stringify(feed)};
      exchange.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    const market = feed+':BTCUSDT';
    const result = await exactBtcResults();
    assert.deepEqual(result,[market]);
    await evaluate(`document.querySelector('#picker-options [data-instrument="${market}"]').click()`);
    await waitMarket(feed,index);
    instruments.push(market);
    assert.deepEqual(await drawingList(market),[]);
    if (feed === 'binance-spot') {
      const spot = await drawLevel(market,.55);
      assert.notEqual(futures.id,spot.id);
      assert.deepEqual((await drawingList('binance:BTCUSDT')).map(item=>item.id),[futures.id]);
      assert.equal(await evaluate("document.querySelector('#watchlist [data-symbol=BTCUSDT]').dataset.instrument"), 'binance:BTCUSDT');
      await until(() => evaluate("document.querySelector('#watchlist [data-instrument=\"binance:BTCUSDT\"] .asset-price').textContent !== '—'"),'futures watchlist quote alongside the spot chart');
    }
  }
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#chart-tabs [role=tab]'),tab=>tab.dataset.instrument)"),instruments);
  await shutDown();
  await launch();
  await waitMarket('okx-spot',3);
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#chart-tabs [role=tab]'),tab=>tab.dataset.instrument)"),instruments);
  for (const [index,feed] of feeds.slice(0,2).entries()) {
    await evaluate(`document.querySelector('#chart-tabs [data-instrument="${feed}:BTCUSDT"]').click()`);
    await waitMarket(feed,index);
    await evaluate("if(document.querySelector('#objects-panel').hidden) document.querySelector('#objects-tab').click(); true");
    await until(() => evaluate("document.querySelectorAll('#object-tree .object-row').length===1"),feed+' drawing restored in the Object Tree');
    assert.equal((await drawingList(feed+':BTCUSDT')).length,1);
  }
  console.log('PASS public exchange search, four BTCUSDT tabs, independent futures watchlist and separate Futures/Spot drawings after restart.');
}

async function exerciseLongDrawingText() {
  await waitForChart();
  const plotPoint = (horizontal, vertical) => evaluate(`(() => {
    const box = document.querySelector('#chart').getBoundingClientRect();
    return [Math.round(box.left + box.width * ${horizontal}), Math.round(box.top + box.height * ${vertical})];
  })()`);
  const initial = [
    'Поддержка сохраняется, пока свеча закрывается выше уровня.',
    'Проверить объём после открытия следующей торговой сессии.',
    'Сравнить реакцию цены на дневном и часовом графиках.'
  ].join('\n');
  const extra = '\nПерепроверить сценарий после закрытия свечи.';
  await clickTool('note');
  await point(...await plotPoint(.32, .24));
  await until(() => evaluate("document.activeElement.id === 'note-input'"), 'focused chart text editor');
  await send('Input.insertText', { text: initial });
  assert.equal(await evaluate("document.querySelector('#note-input').value"), initial, 'the chart text tool accepts more than 120 characters');
  await evaluate("document.querySelector('#note-input').setSelectionRange(0, 9)");
  await send('Input.insertText', { text: 'Уровень поддержки' });
  await evaluate("{ const field = document.querySelector('#note-input'); field.setSelectionRange(field.value.length, field.value.length); }");
  await send('Input.insertText', { text: extra });
  const noteText = 'Уровень поддержки' + initial.slice(9) + extra;
  await sendKey('Enter', { ctrlKey: true }, '#note-input');
  await until(async () => (await saved()).some(item => item.kind === 'note' && item.text === noteText), 'long note saved with replacement and appended text');

  await clickTool('zone');
  await point(...await plotPoint(.28, .46));
  await point(...await plotPoint(.77, .70));
  const zone = await until(async () => (await saved()).find(item => item.kind === 'zone'), 'rectangle saved');
  await evaluate(`document.querySelector('#objects-tab').click();
    document.querySelector(${JSON.stringify(`[data-object-id="${zone.id}"] .object-select`)}).click();`);
  await until(() => evaluate("!document.querySelector('.zone-text-trigger').hidden"), 'rectangle text prompt');
  await evaluate("document.querySelector('.zone-text-trigger').click()");
  await send('Input.insertText', { text: initial });
  assert.equal(await evaluate("document.querySelector('.zone-text-input').value"), initial, 'rectangle inline editor accepts the full text');
  await sendKey('Enter', {}, '.zone-text-input');
  await until(async () => (await saved()).some(item => item.kind === 'zone' && item.text === initial), 'long rectangle label saved');

  await evaluate("document.querySelector('#edit-object').click()");
  await until(() => evaluate("document.querySelector('#object-dialog').open"), 'drawing properties opened');
  await evaluate("document.querySelector('#tab-text').click()");
  assert.equal(await evaluate("document.querySelector('#object-note').value"), initial);
  await evaluate("{ const field = document.querySelector('#object-note'); field.focus(); field.setSelectionRange(field.value.length, field.value.length); }");
  assert.deepEqual(await evaluate("[document.activeElement.id, document.querySelector('#object-note').maxLength]"), ['object-note', -1]);
  await send('Input.insertText', { text: extra });
  assert.equal(await evaluate("document.querySelector('#object-note').value"), initial + extra, 'drawing properties accepts additional text');
  await evaluate("document.querySelector('#object-form .dialog-save').click()");
  await until(async () => (await saved()).some(item => item.kind === 'zone' && item.text === initial + extra), 'long rectangle label saved from properties');

  await shutDown();
  await launch();
  await waitForChart();
  const drawings = await saved();
  assert.equal(drawings.find(item => item.kind === 'note')?.text, noteText);
  assert.equal(drawings.find(item => item.kind === 'zone')?.text, initial + extra);
  console.log('PASS long drawing text typed, replaced, and saved using both inline editors and properties, then restored after restart.');
}

async function exerciseCurveCompletion() {
  await waitForChart();
  const traceArrowhead = () => evaluate(`(() => {
    let arrowheads = 0;
    const paths = new WeakMap();
    const canvas = CanvasRenderingContext2D.prototype;
    const { beginPath, moveTo, lineTo, stroke } = canvas;
    canvas.beginPath = function () {
      if (this.canvas.closest('#chart')) paths.set(this, []);
      return beginPath.call(this);
    };
    canvas.moveTo = function (x, y) {
      paths.get(this)?.push({ x, y });
      return moveTo.call(this, x, y);
    };
    canvas.lineTo = function (x, y) {
      paths.get(this)?.push({ x, y });
      return lineTo.call(this, x, y);
    };
    canvas.stroke = function (...args) {
      const points = paths.get(this);
      if (points?.length === 3) {
        const [left, tip, right] = points;
        const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
        if (Math.abs(distance(left, tip) - 11) < .1 && Math.abs(distance(right, tip) - 11) < .1 && distance(left, right) > 2) arrowheads++;
      }
      return stroke.apply(this, args);
    };
    window.curveArrows = () => arrowheads;
    window.clearCurveArrows = () => { arrowheads = 0; };
  })()`);
  const arrowPainted = () => until(() => evaluate('curveArrows() > 0'), 'the Curve arrowhead was drawn');
  await traceArrowhead();
  const curves = async () => (await saved()).filter(item => item.kind === 'path');
  const pointerReady = () => evaluate("document.querySelector('[data-tool=pointer]').ariaPressed === 'true' && !document.querySelector('#chart').classList.contains('drawing')");
  const plotPoint = (horizontal, vertical) => evaluate(`(() => {
    const box = document.querySelector('#chart canvas').getBoundingClientRect();
    return [Math.round(box.left + box.width * ${horizontal}), Math.round(box.top + box.height * ${vertical})];
  })()`);
  async function drawCurve() {
    await clickTool('path');
    for (const [x,y] of [[.28,.6],[.39,.37],[.51,.56]]) await point(...await plotPoint(x,y));
    const cursor = await plotPoint(.78,.28);
    await mouse('mouseMoved', ...cursor);
    return cursor;
  }
  async function rightClick(x,y) {
    await send('Input.dispatchMouseEvent', { type:'mousePressed',x,y,button:'right',buttons:2,clickCount:1 });
    await send('Input.dispatchMouseEvent', { type:'mouseReleased',x,y,button:'right',clickCount:1 });
  }
  async function escape() {
    const event = { key:'Escape',code:'Escape',windowsVirtualKeyCode:27 };
    await send('Input.dispatchKeyEvent', { ...event,type:'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...event,type:'keyUp' });
  }

  const cursor = await drawCurve();
  await evaluate('clearCurveArrows()');
  await rightClick(...cursor);
  const byMouse = await until(async () => (await curves())[0], 'Curve completed with right-click');
  assert.equal(byMouse.anchors.length, 3, 'only placed points are saved');
  assert.ok(await pointerReady());
  assert.ok(await evaluate("!document.querySelector('#chart-context-menu:popover-open, #drawing-context-menu:popover-open')"));
  await arrowPainted();
  console.log('PASS Curve right-click saves the points, shows the arrowhead and returns to the pointer.');

  await evaluate("document.querySelector('#delete-drawing').click()");
  await until(async () => (await curves()).length === 0, 'completed Curve deleted');
  await drawCurve();
  await evaluate('clearCurveArrows()');
  await escape();
  const byKeyboard = await until(async () => (await curves())[0], 'Curve completed with Escape');
  assert.equal(byKeyboard.anchors.length, 3);
  assert.ok(await pointerReady());
  await arrowPainted();
  assert.equal(await evaluate("document.querySelector('#favorites [data-tool=path]').ariaLabel"), 'Кривая');
  await clickTool('path');
  await point(...await plotPoint(.34,.45));
  await rightClick(...await plotPoint(.64,.53));
  assert.ok(await pointerReady());
  assert.deepEqual((await curves()).map(item => item.id), [byKeyboard.id]);
  await shutDown();
  await launch();
  await waitForChart();
  assert.deepEqual((await curves()).map(item => item.anchors), [byKeyboard.anchors]);
  await traceArrowhead();
  await evaluate("if (document.querySelector('#objects-panel').hidden) document.querySelector('#objects-tab').click()");
  const savedRow = `document.querySelector(${JSON.stringify(`[data-object-id="${byKeyboard.id}"] .object-select`)})`;
  await until(() => evaluate(`Boolean(${savedRow})`), 'the saved Curve in the Object Tree');
  await evaluate(`${savedRow}.click()`);
  await arrowPainted();
  console.log('PASS Escape saves a new Curve with an arrowhead, and the arrowhead is drawn again after restart.');
}

async function exerciseMarker() {
  await waitForChart();
  const marker = '#tools-list [data-tool="marker"]';
  assert.equal(await evaluate(`document.querySelector('${marker}')?.getAttribute('aria-label')`), 'Маркер');
  assert.match(await evaluate(`window.market.saveDrawing('demo:BTCUSDT', { id:'invalid-marker', kind:'marker', text:'', anchors:Array(2) })
    .then(() => 'accepted', error => error.message)`), /Invalid drawing/);
  const armed = () => evaluate(`document.querySelector('${marker}').ariaPressed === 'true'`);
  const strokes = async () => (await saved()).filter(item => item.kind === 'marker');
  const traceInk = () => evaluate(`(() => {
    const canvas = CanvasRenderingContext2D.prototype;
    const { beginPath, moveTo, stroke } = canvas;
    const starts = new WeakMap();
    window.markerInk = [];
    canvas.beginPath = function () { starts.delete(this); return beginPath.call(this); };
    canvas.moveTo = function (x, y) {
      if (!starts.has(this)) starts.set(this, { x, y });
      return moveTo.call(this, x, y);
    };
    canvas.stroke = function (...args) {
      const start = starts.get(this);
      if (start && this.canvas.closest('#chart') && this.lineWidth === 8 && this.lineCap === 'round' && this.strokeStyle === '#000000') {
        const { left, top } = this.canvas.getBoundingClientRect();
        window.markerInk.push({ x: left + start.x, y: top + start.y });
      }
      return stroke.apply(this, args);
    };
  })()`);
  await traceInk();
  const plot = await evaluate(`(() => {
    const { left, top, width, height } = document.querySelector('#chart canvas').getBoundingClientRect();
    return { left, top, width, height };
  })()`);
  const x = Math.round(plot.left + plot.width * .4), y = Math.round(plot.top + plot.height * .4);
  const start = () => mouse('mousePressed', x, y, true);
  const drag = (dx, dy) => mouse('mouseMoved', x + dx, y + dy, true);
  const release = (dx, dy) => mouse('mouseReleased', x + dx, y + dy);
  const rightClick = async () => {
    await send('Input.dispatchMouseEvent', { type:'mousePressed', x, y, button:'right', buttons:2, clickCount:1 });
    await send('Input.dispatchMouseEvent', { type:'mouseReleased', x, y, button:'right', clickCount:1 });
  };
  const escape = async () => {
    const key = { key:'Escape', code:'Escape', windowsVirtualKeyCode:27 };
    await send('Input.dispatchKeyEvent', { ...key, type:'rawKeyDown' });
    await send('Input.dispatchKeyEvent', { ...key, type:'keyUp' });
  };

  await clickTool('marker');
  assert.ok(await armed());
  await mouse('mouseMoved', x + 120, y + 80);
  await point(x, y);
  assert.equal((await strokes()).length, 0, 'hover and click must not record a stroke');
  assert.deepEqual(await evaluate('window.markerInk'), [], 'hover and click must not paint ink');
  assert.ok(await armed());
  await start();
  await drag(7, 25);
  await drag(40, 35);
  await drag(70, 5);
  await until(() => evaluate(`window.markerInk.some(point => Math.hypot(point.x - ${x}, point.y - ${y}) < 2)`), 'marker ink under the pointer during drag');
  assert.equal((await strokes()).length, 0, 'a stroke is persisted only when finished');
  await release(70, 5);
  const [first] = await until(async () => { const items = await strokes(); return items.length === 1 && items; }, 'first marker stroke');
  assert.ok(first.anchors.length >= 4);
  assert.ok(first.anchors.some(point => point.timestamp % 300_000), 'freehand points preserve sub-candle positions');
  assert.ok(await armed());
  await mouse('mouseMoved', x - 40, y + 140);
  assert.deepEqual(await strokes(), [first], 'released strokes are unaffected by hover');

  await start();
  await drag(-3, 0);
  await release(-3, 0);
  await until(async () => (await strokes()).length === 2, 'independent second stroke beginning over the first');
  await rightClick();
  assert.equal(await armed(), false);
  assert.ok(await evaluate("document.querySelector('[data-tool=pointer]').ariaPressed === 'true' && !document.querySelector('#chart-context-menu:popover-open, #drawing-context-menu:popover-open')"));
  console.log('PASS Marker draws separate freehand strokes only while pressed, stays armed after release and exits on right-click.');

  await clickTool('marker');
  await start();
  await drag(8, -24);
  await drag(42, -80);
  await escape();
  await release(42, -80);
  assert.equal(await armed(), false);
  await until(async () => (await strokes()).length === 3, 'in-progress stroke retained by Escape');
  const before = await strokes();
  await shutDown();
  await launch();
  await waitForChart();
  assert.deepEqual(await strokes(), before);
  assert.equal(await armed(), false);
  await traceInk();
  await mouse('mouseMoved', x, y);
  await until(() => evaluate('window.markerInk.length > 0'), 'rounded marker ink redrawn from saved strokes');
  console.log('PASS Escape completes the active Marker stroke, and all three strokes survive a Windows restart.');
}

async function hoverCandleTime(position = 0) {
    const [x,y] = await evaluate(`(() => {
      const box = document.querySelector('#chart canvas').getBoundingClientRect();
      return [Math.ceil(box.left + 2 + box.width * ${position}),Math.round(box.top + box.height * .45)];
    })()`);
    await mouse('mouseMoved', x, y + 1);
    await mouse('mouseMoved', x, y);
    const text = await evaluate("document.querySelector('#ohlc strong').textContent");
    const [,day,month,year,hour,minute] = /^(\d+)\s+(\S+)\s+(\d{4}).*?(\d{2}):(\d{2})$/u.exec(text) ?? [];
    const monthIndex = ['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'].indexOf(month?.slice(0,3));
    assert.ok(monthIndex >= 0, `Unreadable candle timestamp: ${text}`);
    return Date.UTC(+year,monthIndex,+day,+hour,+minute);
}

async function exerciseIntervalViewport() {
  await waitForChart();
  const duration = {'5m':300_000,'15m':900_000,'1h':3_600_000,'4h':14_400_000,'1d':86_400_000,'1w':604_800_000};
  const hoverTime = hoverCandleTime;
  const tail = timeframe => evaluate(`window.market.bars({instrument:'demo:BTCUSDT',interval:'${timeframe}'}).then(result => result.bars.at(-1).timestamp)`);
  const pan = direction => evaluate(`document.querySelector('[data-chart-action=pan-${direction}]').click()`);
  const choose = timeframe => `document.querySelector('#intervals [data-interval="${timeframe}"]').click()`;
  const selected = timeframe => evaluate(`document.querySelector('#intervals [data-interval="${timeframe}"]').ariaPressed === 'true'`);

  await clickFrame('1d');
  await evaluate("document.querySelector('[data-chart-action=pan-left]').click()");
  let left = await hoverTime();
  const latestFine = await tail('5m');
  assert.ok(latestFine - left > 1200 * duration['5m'], 'fixture must be older than the default fine history page');
  await clickFrame('5m');
  let shown = await hoverTime();
  assert.ok(Math.abs(shown - left) <= duration['5m'], `5m changed left edge from ${new Date(left).toISOString()} to ${new Date(shown).toISOString()}`);
  for (let i = 0; i < 10; i++) await pan('right');
  let later = await hoverTime();
  assert.ok(later > shown && later < shown + duration['1d'], 'panning right advances through newer history without jumping to live');
  shown = later;

  for (const timeframe of ['15m','1h','1w','4h','1d']) {
    left = shown;
    await clickFrame(timeframe);
    shown = await hoverTime();
    assert.ok(Math.abs(shown - left) <= duration[timeframe], `${timeframe} changed left edge from ${new Date(left).toISOString()} to ${new Date(shown).toISOString()}`);
  }
  console.log('PASS The historical left edge stays within one destination bar across all six intervals, including a date outside the first 5m page.');

  const beforeRapid = await hoverTime();
  await evaluate(`${choose('4h')}; ${choose('1h')}; ${choose('15m')}`);
  await until(() => selected('15m'), 'the latest requested interval');
  await waitForChart();
  assert.ok(Math.abs(await hoverTime() - beforeRapid) <= duration['15m'], 'the last request keeps the original location');
  console.log('PASS Rapid historical interval changes apply only the final selection.');

  await clickFrame('5m');
  const historical = await hoverTime();
  await evaluate("document.querySelector('#latest').click()");
  await waitForChart();
  await until(async () => await hoverTime() > historical + 7 * duration['1d'], 'return to the latest history window');
  const current = await hoverTime(.86);
  await clickFrame('15m');
  const recent = await hoverTime(.86);
  assert.ok(Math.abs(recent - await tail('15m')) < 72 * duration['15m'] && Math.abs(recent - current) < 72 * duration['15m']);
  console.log('PASS Return to latest restores the current window, and a live-edge interval switch stays near the latest candles.');

  for (let i = 0; i < 16; i++) await pan('left');
  await clickFrame('5m');
  await evaluate("document.querySelector('#latest').click()");
  await waitForChart();
  await until(async () => Math.abs(await hoverTime(.86) - latestFine) < 72 * duration['5m'], 'return to latest 5m candles');
  await clickFrame('15m');
  assert.ok(Math.abs(await hoverTime(.86) - await tail('15m')) < 72 * duration['15m'], 'an earlier historical view must not override live following');
  console.log('PASS A remembered historical view does not override live following on the next interval.');

  await clickFrame('5m');
  await evaluate("document.querySelector('#import').click()");
  await until(() => evaluate("document.querySelector('#status').textContent.includes('Данные CSV') && !document.querySelector('#chart').classList.contains('loading')"), 'imported test chart');
  await pan('left');
  const beforeMissing = await hoverTime();
  await evaluate(choose('1w'));
  await until(() => evaluate("document.querySelector('#status').textContent.includes('недоступны') && !document.querySelector('#chart').classList.contains('loading')"), 'unavailable historical interval message');
  assert.equal(await selected('5m'), true);
  assert.equal(await hoverTime(), beforeMissing);
  console.log('PASS A timeframe with no candle for the selected date leaves the previous CSV chart in place.');
}

async function exerciseTabViewports() {
  await waitForChart();
  const tab = () => evaluate("document.querySelector('#chart-tabs [aria-selected=true]').id");
  const select = id => `document.getElementById(${JSON.stringify(id)}).click()`;
  const pan = direction => evaluate(`document.querySelector('[data-chart-action=pan-${direction}]').click()`);
  async function open(instrument) {
    await evaluate(`(() => {
      document.querySelector('#new-chart-tab').click();
      const input = document.querySelector('#picker-input');
      input.value = ${JSON.stringify(instrument.split(':')[1])};
      input.dispatchEvent(new Event('input',{bubbles:true}));
      document.querySelector(${JSON.stringify(`#picker-options [data-instrument="${instrument}"]`)}).click();
    })()`);
    await waitForChart();
    return tab();
  }
  async function view() { return [await hoverCandleTime(.12), await hoverCandleTime(.46)]; }
  async function matches(expected, step, description) {
    const observed = await view();
    assert.ok(observed.every((time, index) => Math.abs(time - expected[index]) <= step),
      `${description}: ${observed.map(time => new Date(time).toISOString())} vs ${expected.map(time => new Date(time).toISOString())}`);
  }

  const first = await tab();
  await clickFrame('1d');
  await pan('left');
  await clickFrame('5m');
  await evaluate("document.querySelector('[data-chart-action=zoom-in]').click()");
  const firstView = await view();
  const latest = await evaluate("window.market.bars({instrument:'demo:BTCUSDT',interval:'5m'}).then(page => page.bars.at(-1).timestamp)");
  assert.ok(latest - firstView[0] > 1200 * 300_000);

  const second = await open('demo:ETHUSDT');
  await clickFrame('4h');
  for (let i=0; i<5; i++) await pan('left');
  await evaluate("document.querySelector('[data-chart-action=zoom-out]').click()");
  const secondView = await view();
  await evaluate(select(first));
  await waitForChart();
  await matches(firstView, 300_000, 'BTC historical tab restores its date and horizontal scale');
  await evaluate(select(second));
  await waitForChart();
  await matches(secondView, 14_400_000, 'ETH tab restores its own time and zoom');
  console.log('PASS Tabs with different instruments, intervals, and zoom restore their own views, including history outside the initial data page.');

  const third = await open('demo:BTCUSDT');
  await clickFrame('5m');
  await evaluate("document.querySelector('#latest').click()");
  await waitForChart();
  const liveView = await view();
  assert.ok(latest - liveView[0] < 300 * 300_000);
  await evaluate(`${select(first)}; ${select(second)}; ${select(third)}; ${select(first)}`);
  await waitForChart();
  assert.equal(await tab(),first);
  await matches(firstView, 300_000, 'late loads do not overwrite the first BTC tab');
  await evaluate(select(third));
  await waitForChart();
  await matches(liveView, 300_000, 'second BTC tab remains at the latest candles');
  console.log('PASS Two tabs on the same instrument and interval stay independent during rapid changes and keep separate live-follow state.');

  await pan('left');
  await pan('left');
  await evaluate(`document.querySelector('#latest').click(); ${select(second)}`);
  await waitForChart();
  await delay(240);
  await matches(secondView, 14_400_000, 'return to latest cannot pan the next tab');
  console.log('PASS Returning to the latest candle cannot move the next tab after switching.');
}

// Measure the rendered tick spacing, including on an unfocused pane. Avoid
// reading private chart state or assuming a particular price or volume.
async function installAxisSample() {
  await evaluate(`(() => {
    const ticks = new WeakMap();
    const proto = CanvasRenderingContext2D.prototype;
    const {fillText, clearRect} = proto;
    proto.clearRect = function(...args) {
      ticks.delete(this.canvas);
      return clearRect.apply(this, args);
    };
    proto.fillText = function(text,x,y,...rest) {
      const m = /^([−+-]?[\\d\\s]+(?:[.,]\\d+)?)\\s*(тыс\\.|млн|млрд)?$/.exec(String(text));
      if (m && this.canvas.clientWidth < 160) {
        const values = ticks.get(this.canvas) ?? new Map();
        const scale = {'тыс.':1e3, 'млн':1e6, 'млрд':1e9}[m[2]] ?? 1;
        values.set(y, Number(m[1].replace(/\\s/g,'').replace(',','.').replace('−','-'))*scale);
        ticks.set(this.canvas, values);
      }
      return fillText.call(this,text,x,y,...rest);
    };
    window.axisSample = (root,kind) => {
      const host = document.querySelector(root);
      const box = document.querySelector('#chart [data-'+kind+'-scale]').getBoundingClientRect();
      const offset = box.top - document.querySelector('#chart').getBoundingClientRect().top;
      const rect = host.getBoundingClientRect();
      const x = Math.round(rect.right-18), y = Math.round(rect.top+offset+box.height/2);
      const rows = [...host.querySelectorAll('canvas')].filter(c=>{
        const b=c.getBoundingClientRect();
        return b.left<x && b.right>x && b.top<y && b.bottom>y;
      }).map(c=>[...(ticks.get(c)??[])].sort(([a],[b])=>a-b));
      const values = rows.find(row=>row.length>=2);
      const slope = values && (values[0][1]-values.at(-1)[1])/(values.at(-1)[0]-values[0][0]);
      return {x,y,slope,rows};
    };
  })()`);
}

async function exerciseSplitScales(click, ready, layout) {
  await installAxisSample();
  const sample=(root,kind)=>evaluate(`window.axisSample('${root}','${kind}')`);
  async function wheel(root, kind, deltaY) {
    const {x,y}=await sample(root,kind);
    await mouse('mouseMoved',x,y);
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY});
    await delay(120);
    const value=await sample(root,kind);
    assert.ok(value.slope>0, JSON.stringify(value));
    return value.slope;
  }
  const initial=(await layout()).selected;
  const expected={};
  for (const root of ['#chart','.other-chart']) {
    for (const kind of ['price','indicator']) {
      const base=await wheel(root,kind,120);
      const expanded=await wheel(root,kind,-120);
      const compressed=await wheel(root,kind,120);
      console.log(root,kind,'units/px',base,expanded,compressed);
      assert.ok(expanded<base*.94 && compressed>expanded*1.07,root+' '+kind+' wheel direction');
      assert.ok(Math.abs(compressed/base-1)<.05,'equal opposite deltas restore scale');
      if (root==='#chart') await wheel(root,kind,-120);
      else expected[kind]=compressed;
      assert.equal((await layout()).selected,initial);
      console.log('PASS wheel both directions without changing focus',root,kind);
    }
  }
  await click('.other-chart canvas');
  await waitForChart();
  await ready(2);
  assert.notEqual((await layout()).selected,initial);
  // The main canvas is reused. Its old ticks remain until the next paint.
  await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
  for (const kind of ['price','indicator']) {
    const restored=(await sample('#chart',kind)).slope;
    const peer=await sample('.other-chart',kind);
    console.log('focus',kind,expected[kind],restored,peer.slope);
    assert.ok(Math.abs(restored/expected[kind]-1)<.05,kind+' scale after focus: '+expected[kind]+' -> '+restored);
    assert.ok(peer.slope<restored*.94,'separate '+kind+' scales');
    console.log('PASS independent scale survives switching focus',kind);
  }
  await click('.other-chart canvas');
  await waitForChart();
  await ready(2);
  assert.equal((await layout()).selected,initial);
}

async function exerciseSplit() {
  await send('Runtime.enable');
  await waitForChart();
  const shot=async label=>{
    if (!process.env.ANALOGUE_SMOKE_SHOTS) return;
    const {data}=await send('Page.captureScreenshot',{format:'png'});
    await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,label+'.png'),Buffer.from(data,'base64'));
  };
  const click=async selector=>{
    const {x,y}=await middle(selector);
    await point(x,y);
  };
  const layout=()=>evaluate("JSON.parse(localStorage.getItem('workspace-chart-tabs')).tabs[0].view.layout");
  const ready=n=>until(()=>evaluate(`document.querySelectorAll('.other-chart').length===${n-1} && [...document.querySelectorAll('.other-chart')].every(c=>c.querySelector('canvas') && c.querySelector('.chart-legend').textContent && !c.querySelector('.panel-wait').textContent)`),'split candles');
  async function change(mode,n) {
    await click('#layout-button');
    await until(()=>evaluate("document.querySelector('#layout-menu').matches(':popover-open')"),'layout popover');
    await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
    if (mode==='c11') await shot('menu-open');
    await click('#layout-menu [data-layout='+mode+']');
    await until(()=>evaluate("document.querySelector('.chart-grid').dataset.layout==='"+mode+"'"),mode);
    await ready(n);
  }
  await clickFrame('5m');
  await change('c11',2);
  assert.deepEqual((await layout()).links,{instrument:false,interval:false,crosshair:true,time:false,range:false});
  assert.equal(await evaluate("document.querySelector('.other-chart').getBoundingClientRect().left>document.querySelector('#chart').getBoundingClientRect().left"),true);
  console.log('PASS side by side and default sync');
  await exerciseSplitScales(click,ready,layout);
  await click('.other-chart canvas');
  await waitForChart();
  assert.equal((await layout()).selected,1);
  await clickFrame('15m');
  await evaluate("document.getElementById('symbol-picker-button').click()");
  await chooseFromPicker('ETHUSDT');
  await ready(2);
  const markets=async()=>(await layout()).panels.slice(0,2).map(p=>p.symbol+':'+p.interval);
  assert.deepEqual(await markets(),['BTCUSDT:5m','ETHUSDT:15m']);
  console.log('PASS active market and interval are independent');
  await shot('columns');
  await change('r11',2);
  assert.equal(await evaluate("document.querySelector('#chart').getBoundingClientRect().top>document.querySelector('.other-chart').getBoundingClientRect().top"),true);
  await click('.other-chart canvas');
  await waitForChart();
  await ready(2);
  assert.equal(await evaluate("document.getElementById('instrument-title').textContent"),'BTCUSDT');
  assert.deepEqual(await markets(),['BTCUSDT:5m','ETHUSDT:15m']);
  const {x,y}=await middle('#chart canvas');
  const peerOhlc=()=>evaluate("document.querySelector('.other-chart .chart-legend').textContent");
  const latest=await peerOhlc();
  await mouse('mouseMoved',x,y);
  await until(async()=>await peerOhlc()!==latest,'linked time on ETH');
  await shot('rows');
  await click('#layout-button');
  await shot('menu');
  await click('#layout-button');
  console.log('PASS stacked panels, focus and retained markets');
  await change('c1',1);
  await change('c11',2);
  assert.deepEqual(await markets(),['BTCUSDT:5m','ETHUSDT:15m']);
  console.log('PASS single then split remembers second pane');
  await click('.other-chart canvas');
  await waitForChart();
  const old=await hoverCandleTime(.46);
  await evaluate("document.querySelector('[data-chart-action=pan-left]').click()");
  const shifted=await hoverCandleTime(.46);
  const chartWidth=()=>evaluate("document.querySelector('#chart canvas').getBoundingClientRect().width");
  const shiftedWidth=await chartWidth();
  assert.notEqual(shifted,old);
  await click('.other-chart canvas');
  await waitForChart();
  await ready(2);
  await evaluate("document.getElementById('new-chart-tab').click()");
  await chooseFromPicker('SOLUSDT');
  assert.equal(await evaluate("document.querySelectorAll('.other-chart').length"),0);
  await click('#chart-tabs [role=tab]');
  await waitForChart();
  await ready(2);
  await click('.other-chart canvas');
  await waitForChart();
  assert.equal(await chartWidth(),shiftedWidth);
  assert.equal(await hoverCandleTime(.46),shifted);
  await click('.other-chart canvas');
  await waitForChart();
  await ready(2);
  console.log('PASS independent pan survives selection and tab change');
  const divider=await middle('.split-grip');
  await mouse('mouseMoved',divider.x,divider.y);
  assert.equal(await evaluate(`document.elementFromPoint(${divider.x},${divider.y}).className`),'split-grip');
  await mouse('mousePressed',divider.x,divider.y,true);
  await mouse('mouseMoved',divider.x+35,divider.y,true);
  await mouse('mouseMoved',divider.x+70,divider.y,true);
  await mouse('mouseReleased',divider.x+70,divider.y);
  await until(async()=>(await layout()).ratio>.51,'resize split');
  await click('#layout-button');
  for(const key of ['instrument','interval','time','range','crosshair']) await click('#layout-menu [data-link='+key+']');
  await click('#layout-button');
  await ready(2);
  assert.deepEqual(await markets(),['BTCUSDT:5m','BTCUSDT:5m']);
  assert.deepEqual((await layout()).links,{instrument:true,interval:true,crosshair:false,time:true,range:true});
  await clickFrame('15m');
  await ready(2);
  assert.deepEqual(await markets(),['BTCUSDT:15m','BTCUSDT:15m']);
  console.log('PASS divider, link controls and linked timeframe');
  const before=await layout();
  await send('Page.reload');
  await waitForChart();
  await ready(2);
  const after=await layout();
  assert.equal(after.ratio,before.ratio);
  assert.deepEqual(after.links,before.links);
  assert.deepEqual(await markets(),['BTCUSDT:15m','BTCUSDT:15m']);
  console.log('PASS layout restored after reload');
  await change('c22',4);
  await change('c4444',16);
  await shot('grid16');
  await change('c1',1);
  await waitForChart();
  assert.ok(!messages.some(m=>/TypeError|ReferenceError|RangeError/.test(m)),JSON.stringify(messages));
  console.log('PASS four, sixteen and back to one chart, no renderer exceptions');
}

async function exerciseViewHistory() {
  await waitForChart();
  await watchPriceScaleLabels();
  const paint=()=>evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true)))))");
  const keys=async key=>{
    const f={key,code:'Key'+key.toUpperCase(),modifiers:2,windowsVirtualKeyCode:key.toUpperCase().charCodeAt(0)};
    for(const type of ['rawKeyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,...f});
    await paint();
  };
  const button=async id=>{
    const {x,y}=await middle('#drawing-'+id);
    await point(x,y);
    await paint();
  };
  const state=()=>evaluate("['undo','redo'].map(k=>!document.querySelector('#drawing-'+k).disabled)");
  const dates=async()=>[await hoverCandleTime(.23),await hoverCandleTime(.62)];
  const drag=async(dx,dy)=>{
    const {x,y}=await middle('#chart canvas');
    await mouse('mouseMoved',x,y);
    await mouse('mousePressed',x,y,true);
    for(let i=1;i<=5;i++) await mouse('mouseMoved',x+dx*i/5,y+dy*i/5,true);
    await mouse('mouseReleased',x+dx,y+dy);
    await paint();
  };
  const initial=await dates();
  await drag(192,0);
  const panned=await dates();
  assert.notDeepEqual(initial,panned);
  assert.deepEqual(await state(),[true,false]);
  await keys('z');
  assert.deepEqual(await dates(),initial);
  assert.deepEqual(await state(),[false,true]);
  await button('redo');
  assert.deepEqual(await dates(),panned);
  console.log('PASS horizontal drag is a single undo step; redo restores exact timestamps');
  const {x,y}=await middle('#chart canvas');
  const start=Date.now()/1000-.1;
  await Promise.all(Array.from({length:3},(_,i)=>send('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:0,deltaY:-90,timestamp:start+i*.03})));
  await paint();
  const zoomed=await dates();
  assert.notDeepEqual(zoomed,panned);
  await button('undo');
  assert.deepEqual(await dates(),panned);
  await keys('y');
  assert.deepEqual(await dates(),zoomed);
  console.log('PASS grouped wheel and Ctrl+Y restore zoom around pointer');
  const slope=await priceSlope();
  await wheelPriceScale(240);
  await paint();
  const compressed=await priceSlope();
  assert.ok(compressed>slope*1.1);
  await keys('z');
  await until(async()=>Math.abs((await priceSlope())/slope-1)<.01,'restore auto scale');
  await keys('y');
  await until(async()=>Math.abs((await priceSlope())/compressed-1)<.01,'restore manual scale');
  const priceOrigin=()=>evaluate(`(()=>{
    const labels=[...window.priceScaleLabels.values()].find(m=>m.size>=3);
    const ticks=[...labels.entries()].sort(([a],[b])=>a-b);
    const [y,v]=ticks[0], [z,w]=ticks.at(-1);
    return v-y*(w-v)/(z-y);
  })()`);
  const original=await priceOrigin();
  await drag(0,170);
  const moved=await priceOrigin();
  assert.ok(Math.abs(moved-original)>100*compressed);
  await keys('z');
  await until(async()=>Math.abs(await priceOrigin()-original)<3*compressed,'vertical undo');
  await keys('y');
  await until(async()=>Math.abs(await priceOrigin()-moved)<3*compressed,'vertical redo');
  console.log('PASS manual price zoom, vertical drag and both directions of history');
  for(const type of ['mousePressed','mouseReleased']) await send('Input.dispatchMouseEvent',{type,x,y,button:'right',clickCount:1});
  await until(()=>evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Сбросить вид графика') && b.offsetWidth)"),'context menu');
  await evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Сбросить вид графика') && b.offsetWidth).click()");
  await paint();
  assert.deepEqual(await dates(),initial);
  await keys('z');
  assert.deepEqual(await dates(),zoomed);
  assert.ok(Math.abs(await priceOrigin()-moved)<3*compressed);
  await keys('y');
  assert.deepEqual(await dates(),initial);
  console.log('PASS context-menu reset, undo restores both axes and redo returns to live');
  await keys('z');
  await drag(100,0);
  assert.deepEqual(await state(),[true,false]);
  console.log('PASS new gesture clears redo');
}

async function exerciseLastPriceRange() {
  await waitForChart();
  await watchPriceScaleLabels();
  const {x, top, height} = await evaluate(`(() => {
    const axis = document.querySelector('[data-price-scale=right]').getBoundingClientRect();
    const ctx = CanvasRenderingContext2D.prototype;
    const {stroke,moveTo} = ctx;
    const startY = new WeakMap();
    ctx.moveTo = function(x, y) {
      startY.set(this, y);
      return moveTo.call(this, x, y);
    };
    window.priceStrokes = [];
    ctx.stroke = function (...args) {
      if (this.canvas.closest('#chart') && this.canvas.clientHeight === axis.height) {
        const pattern = this.getLineDash().join(',');
        const y = startY.get(this);
        if (y >= 0 && y < axis.height && (pattern === '1,3' || pattern === '4,5')) window.priceStrokes.push(pattern);
      }
      return stroke.apply(this, args);
    };
    return {x:Math.round(axis.left * .45),top:Math.round(axis.top),height:Math.round(axis.height)};
  })()`);
  await wheelPriceScale(120);
  const move = async direction => {
    const a = top + Math.round(height * (direction > 0 ? .15 : .85));
    const b = top + Math.round(height * (direction > 0 ? .85 : .15));
    await mouse('mouseMoved', x, a);
    await mouse('mousePressed', x, a, true);
    await mouse('mouseMoved', x, (a+b)/2, true);
    await mouse('mouseMoved', x, b, true);
    await mouse('mouseReleased', x, b);
    await delay(120);
  };
  for (const [direction, visible] of [[0,true],[1,false],[-1,false],[1,true]]) {
    if (direction) {
      await move(direction);
      await move(direction);
      if (direction === -1) {
        await move(direction);
        await move(direction);
      }
    }
    await evaluate('window.priceStrokes.length = 0');
    await mouse('mouseMoved', x+17, top+height*.4);
    await delay(1250); // include the 1 s last-price timer redraw
    const state = await evaluate(`({
      line:priceStrokes.includes('1,3'), crosshair:priceStrokes.includes('4,5'),
      label:[...priceScaleLabels.values()].some(row => [...row].some(([y,price]) =>
        y >= 0 && y < ${height} && price === Number(document.querySelector('#quote').textContent.replace(/\\s/g,'').replace(',','.'))))
    })`);
    if (process.env.ANALOGUE_SMOKE_SHOTS) {
      const {data} = await send('Page.captureScreenshot');
      await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS, 'price-'+direction+'-'+visible+'.png'),Buffer.from(data,'base64'));
    }
    console.log({direction, visible, state});
    assert.deepEqual(state, {line:visible, crosshair:true, label:visible});
  }
}

async function exerciseStructureStudy(){
  const src=await readFile(process.env.ANALOGUE_SMOKE_STRUCTURE,'utf8');
  const q=selector=>'document.querySelector('+JSON.stringify(selector)+')';
  const click=selector=>evaluate(q(selector)+'.click()');
  const shot=async label=>{
    if(!process.env.ANALOGUE_SMOKE_SHOTS)return;
    await delay(350);
    const {data}=await send('Page.captureScreenshot');
    await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,label+'.png'),Buffer.from(data,'base64'));
  };
  await waitForChart();
  await send('Runtime.enable');
  await evaluate(`(()=>{
    const ctx=CanvasRenderingContext2D.prototype,draw=ctx.fillText;
    window.studyTags=new Set();
    ctx.fillText=function(text,...args){
      if(['HH','HL','LH','LL','BOS','CHoCH','SH','SL'].includes(text))window.studyTags.add(text);
      return draw.call(this,text,...args);
    };
  })()`);
  await click('#study-editor-button');
  await evaluate(q('#study-editor textarea')+'.select()');
  await send('Input.insertText',{text:src});
  await click('[data-act=run]');
  console.log('Compile:',await evaluate(q('.study-note')+'.textContent'));
  await shot('study-open');
  assert.equal(await evaluate(q('.study-note')+'.dataset.error'),'false');
  await click('[data-act=close]');
  await shot('structure');
  const tags=await evaluate('[...window.studyTags]');
  console.log('Rendered canvas labels:',tags);
  assert.ok(tags.some(t=>['HH','HL','LH','LL'].includes(t))&&tags.some(t=>['BOS','CHoCH'].includes(t)));
  const last='.pane-indicator:last-child ';
  await click(last+'[data-indicator-action=settings]');
  const fields=await evaluate("Array.from(document.querySelectorAll('.indicator-row [data-page=arguments] label')).map(el=>el.firstElementChild.type)");
  console.log('Settings',fields);
  assert.equal(fields.filter(t=>t==='color').length,8);
  assert.equal(fields.filter(t=>t==='select-one').length,2);
  assert.equal(fields.length,17);
  await shot('settings');
  await evaluate("document.querySelector('.indicator-row input[type=number]').value=3;document.querySelector('.indicator-row select').value='Dotted'");
  await click('.indicator-row button[type=submit]');
  const state=()=>evaluate("JSON.parse(localStorage.getItem('chart-indicators')).at(-1).study");
  assert.equal((await state()).settings.pivotLen,3);
  assert.equal((await state()).settings.chochLineStyleInput,'Dotted');
  await click(last+'[data-indicator-action=visibility]');
  assert.equal(await evaluate(q(last.trim())+'.dataset.hidden'),'true');
  await click(last+'[data-indicator-action=visibility]');
  await delay(400);
  await shutDown();await launch();await waitForChart();
  assert.equal((await state()).settings.pivotLen,3);
  assert.equal((await state()).source,src.replaceAll('\r\n','\n'));
  await shot('restored');
  await click(last+'[data-indicator-action=remove]');
  assert.equal(await state(),undefined);
  console.log('PASS custom structure indicator, style change, visibility, restore, remove',messages);
  assert.equal(messages.length,0);
}

async function exerciseAlertZoom(){
  await waitForChart();
  const {x,y}=await middle('#chart canvas');
  const line='.chart-content .alert-level:not([hidden])';
  const price=()=>evaluate("window.priceAlerts.run({op:'list'}).then(s=>s.alerts[0].price)");
  const wheel=async (at,deltaY)=>{
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',...at,deltaX:0,deltaY});
    await delay(320);
  };
  await mouse('mouseMoved',x,y-75);
  await sendKey('a',{code:'KeyA',altKey:true},'#chart');
  await until(()=>evaluate("document.querySelector('#alert-editor').open"),'alert editor');
  await delay(250);
  const save=await middle('#alert-form button[type=submit]');
  await point(save.x,save.y);
  await until(()=>evaluate("!!document.querySelector('"+line+"')"),'fixed level');
  const fixed=await price();
  const before=await hoverCandleTime(.23);
  const pivot=await middle(line);
  await mouse('mouseMoved',pivot.x,pivot.y);
  assert.ok(await evaluate(`!!document.elementFromPoint(${pivot.x},${pivot.y}).closest('.alert-level')`));
  await wheel(pivot,-240);
  assert.notEqual(await hoverCandleTime(.23),before,'wheel over alert must zoom candles');
  assert.equal(await price(),fixed);
  console.log('PASS zoom directly over alert');
  const axis=await middle('[data-price-scale=right]');
  const at=await middle(line);
  await mouse('mouseMoved',at.x,at.y);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.alert-level span')).pointerEvents"),'none');
  await wheel(axis,240);
  assert.ok(Math.abs((await middle(line)).y-at.y)>2,'level follows manual price scale');
  await wheel(axis,-240);
  assert.ok(Math.abs((await middle(line)).y-at.y)<=1);
  assert.equal(await price(),fixed);
  console.log('PASS price scale, inverse zoom and unchanged trigger');
  await clickTool('zone');
  await point(x-100,at.y-40);await point(x+100,at.y+40);
  await until(async()=>(await saved()).some(d=>d.kind==='zone'),'overlapping rectangle');
  await mouse('mouseMoved',x,at.y);await delay(120);
  assert.equal(await evaluate("!!document.elementFromPoint("+x+","+at.y+").closest('.alert-level')"),false);
  await mouse('mouseMoved',x+170,at.y);await delay(100);
  assert.equal(await evaluate("!!document.elementFromPoint("+(x+170)+","+at.y+").closest('.alert-level')"),true);
  console.log('PASS drawing priority inside, alert accessible outside');
  await mouse('mousePressed',x+170,at.y,true);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x+170,y:at.y+28,button:'left',buttons:1});
  await until(async()=>Math.abs((await middle(line)).y-at.y-28)<=1,'drag preview');
  await mouse('mouseReleased',x+170,at.y+28);
  await until(async()=>await price()!==fixed,'dragged alert price');
  const moved=await price();
  await delay(250);
  assert.ok(Math.abs((await middle(line)).y-at.y-28)<=1);
  await shutDown();await launch();await waitForChart();
  await until(()=>evaluate("!!document.querySelector('"+line+"')"),'alert after restart');
  assert.equal(await price(),moved);
  console.log('PASS drag and restart');
}

async function exerciseDrawingAlerts(){
  await waitForChart();
  const shot=async label=>{
    if(!process.env.ANALOGUE_SMOKE_SHOTS)return;
    await delay(240);
    const {data}=await send('Page.captureScreenshot');
    await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,label+'.png'),Buffer.from(data,'base64'));
  };
  const q=selector=>'document.querySelector('+JSON.stringify(selector)+')';
  const click=async selector=>{
    const {x,y}=await middle(selector);assert.ok(x>0&&y>0,selector);await point(x,y);await delay(200);
  };
  const rules=()=>evaluate("window.priceAlerts.run({op:'list'}).then(s=>s.alerts)");
  const open=()=>evaluate(q('#alert-editor')+'.open');
  const save=async()=>{
    await click('#alert-form button[type=submit]');
    if(await open())throw Error(await evaluate(q('#alert-editor p')+'.textContent')||'editor still open');
  };
  const order=()=>evaluate("[...document.querySelectorAll('#favorites [data-tool]')].map(b=>b.dataset.tool)");
  const before=await order();
  const first=await middle('#favorites button:first-child'),third=await middle('#favorites button:nth-child(3)');
  await mouse('mouseMoved',first.x,first.y);await mouse('mousePressed',first.x,first.y,true);
  await mouse('mouseMoved',first.x+12,first.y,true);await mouse('mouseMoved',third.x+6,third.y,true);
  await mouse('mouseReleased',third.x+6,third.y);await delay(180);
  const moved=await order();assert.equal(moved[2],before[0]);assert.equal(await evaluate(q('#chart')+".classList.contains('drawing')"),false);
  console.log('PASS favorite reordering without starting a drawing');
  const {x,y}=await middle('#chart');
  await clickTool('zone');await point(x-165,y-115);await point(x+165,y+30);
  const zone=await until(async()=>(await saved()).find(d=>d.kind==='zone'),'rectangle saved');
  await delay(250);
  if(!await evaluate(q('#object-crossing')+'.offsetWidth'))await point(x-165,y-70);
  await shot('zone');
  await until(async()=>{
    const action=await middle('#object-crossing');
    return evaluate(`document.querySelector('#favorites-rack').getBoundingClientRect().bottom<=document.querySelector('#object-toolbar').getBoundingClientRect().top &&
      !!document.elementFromPoint(${action.x},${action.y})?.closest('#object-crossing')`);
  },'object toolbar clear of favorites and alert button accessible');
  await click('#object-crossing');await shot('alert-zone');
  assert.equal(await open(),true);assert.equal(await evaluate(q('#alert-condition')+'.options.length'),6);
  assert.equal(await evaluate(q('#alert-condition')+'.value'),'enter');
  await click('#alert-condition');await shot('conditions');
  assert.equal(await evaluate(q('#alert-condition')+".matches(':open')"),true);
  await click('#alert-condition option[value=enter]');
  await save();
  assert.equal((await rules())[0].target.id,zone.id);
  assert.equal(await evaluate("document.querySelectorAll('.alert-level').length"),0);
  console.log('PASS zone creation and binding without extra line');
  await point(x+230,y+80);
  await clickTool('horizontalRay');await point(x-100,y-160);
  await until(async()=>(await saved()).length===2,'ray saved');await delay(300);
  await mouse('mouseMoved',x,y-160);
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y:y-160,button:'right',buttons:2,clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y:y-160,button:'right',buttons:0,clickCount:1});
  await delay(250);await shot('context');
  const sel=await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.offsetWidth&&b.textContent.includes('Добавить оповещение для'))?.textContent");
  assert.ok(sel?.includes('луч'),sel);
  await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.offsetWidth&&b.textContent.includes('Добавить оповещение для')).click()");
  assert.equal(await evaluate(q('#alert-condition')+'.options.length'),5);
  await save();assert.equal((await rules())[1].target.kind,'horizontalRay');
  console.log('PASS ray context menu and 5 conditions');
  await point(x+200,y+100);
  await clickTool('shortPosition');await point(x-180,y-50);await delay(200);
  if((await saved()).length===2)await point(x+125,y+75);
  await until(async()=>(await saved()).length===3,'short position');await delay(240);
  await sendKey('a',{code:'KeyA',altKey:true},'#chart');await shot('position');
  assert.equal(await evaluate(q('#alert-condition')+'.value'),'position');
  assert.equal(await evaluate("document.querySelector('#alert-condition selectedcontent').getBoundingClientRect().bottom<=document.querySelector('#alert-condition').getBoundingClientRect().bottom"),true);
  await save();assert.ok((await rules())[2].target.quantity>0);
  console.log('PASS Short via Alt+A with position metrics');
  await point(x+245,y+130);await mouse('mouseMoved',x,y);
  await sendKey('a',{code:'KeyA',altKey:true},'#chart');
  assert.ok(await open());await save();
  const fixed=(await rules()).at(-1);assert.ok(!fixed.target);
  const line='.chart-content .alert-level:not([hidden])';
  await until(()=>evaluate("!!"+q(line)),'price line');
  const pos=await middle(line);
  await mouse('mouseMoved',x,pos.y);await delay(90);await shot('line');
  assert.equal(await evaluate(q('.chart-content .alert-layer')+".classList.contains('pass-through')"),true);
  assert.equal(await evaluate("document.elementFromPoint("+x+","+pos.y+").closest('.alert-level')===null"),true);
  const axis=await middle('[data-price-scale=right]');
  for(const deltaY of [125,-125,125,-125])await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:axis.x,y:axis.y,deltaY,deltaX:0});
  await delay(320);
  assert.ok(Math.abs((await middle(line)).y-pos.y)<3);
  assert.equal((await rules()).at(-1).price,fixed.price);
  console.log('PASS fixed price, drawing hit priority, wheel in/out');
  await click('#layout-button');await click('#layout-menu [data-layout=c11]');
  await until(()=>evaluate("!!document.querySelector('.other-chart canvas')"),'split view');
  await until(()=>evaluate("!!document.querySelector('.other-chart .alert-level:not([hidden])')"),'split alert after chart load');
  await shot('split-alert');
  assert.equal(await evaluate("document.querySelectorAll('.other-chart .alert-level:not([hidden])').length"),1);
  console.log('PASS split view alert');
  await shutDown();await launch();await waitForChart();
  assert.deepEqual(await order(),moved);assert.equal((await rules()).length,4);
  console.log('PASS retained favorites and four alerts after restart',messages);
  assert.equal(messages.length,0);
  await click('#tools-menu-button');
  const star='#tools-list [data-favorite='+moved[0]+']';
  await evaluate(q(star)+".scrollIntoView({block:'center'})");
  await click(star);
  assert.deepEqual(await order(),moved.slice(1));
  await click(star);
  assert.deepEqual(await order(),[...moved.slice(1),moved[0]]);
  console.log('PASS favorite star removes an item and appends it on restoring');
}

async function exerciseIndicatorUI(){
  await waitForChart();
  await send('Runtime.enable');
  const q=selector=>'document.querySelector('+JSON.stringify(selector)+')';
  const click=selector=>evaluate(q(selector)+'.click()');
  const center=selector=>evaluate('(()=>{const b='+q(selector)+'.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()');
  const hover=async selector=>{await mouse('mouseMoved',...await center(selector));await delay(100);};
  const real=async selector=>{
    const loc=await center(selector);
    assert.ok(loc[0]>0&&loc[1]>0,'not visible '+selector);
    await point(...loc);await delay(180);
  };
  const shot=async label=>{
    if(!process.env.ANALOGUE_SMOKE_SHOTS)return;
    await delay(320);
    const {data}=await send('Page.captureScreenshot');
    await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,label+'.png'),Buffer.from(data,'base64'));
  };
  const last='.pane-indicator:last-child ';
  const state=()=>evaluate("JSON.parse(localStorage.getItem('chart-indicators')).at(-1)");
  const action=name=>last+'[data-indicator-action='+name+']';
  // The floating favorites bar can cover long indicator names and their menu.
  if (await evaluate(q('#favorites-toggle')+".getAttribute('aria-pressed')==='true'")) await click('#favorites-toggle');
  const open=async name=>{await hover(last+'.pane-indicator-name');await real(action(name));};
  const tab=page=>'.iv-tabs [data-page='+page+']';
  const src=[
    'indicator("Dow Theory HH HL LH LL + CHoCH",overlay=true,max_lines_count=300,max_labels_count=300)',
    'n=input.int(5,"Swing Strength",minval=1,maxval=50,group="Structure")',
    'on=input.bool(true,"Show HH / HL / LH / LL",group="Structure")',
    'levels=input.bool(true,"Show Recent Swing High / Low",group="Structure")',
    'bos=input.bool(true,"Show BOS",group="Structure")',
    'change=input.bool(true,"Show CHoCH Trend Change",group="Structure")',
    'col=input.color(color.lime,"Bullish Structure Color",group="Colors")',
    'bear=input.color(color.red,"Bearish Structure Color",group="Colors")',
    'hi=input.color(color.orange,"Swing High Line",group="Colors")',
    'lo=input.color(color.aqua,"Swing Low Line",group="Colors")',
    'mode=input.string("Solid","CHoCH Line Style",options=["Solid","Dashed"],group="CHoCH Line")',
    'width=input.int(3,"CHoCH Line Width",group="CHoCH Line")',
    'highPoint=ta.pivothigh(high,n,n)',
    'if not na(highPoint)',
    '    if on',
    '        label.new(bar_index-n,highPoint,"HH",color=col)',
    '    if levels',
    '        line.new(bar_index-n,highPoint,bar_index,highPoint,color=hi,width=width)'
  ].join('\n');
  await click('#study-editor-button');await evaluate(q('#study-editor textarea')+'.select()');
  await send('Input.insertText',{text:src});await click('[data-act=run]');await click('[data-act=close]');await delay(450);
  assert.equal(await evaluate(q(last+'.pane-indicator-args')+'.textContent'),'5 Solid 3');
  await open('more');await shot('more');
  assert.equal(await evaluate("document.querySelector('#indicator-menu').matches(':popover-open')"),true);
  await hover('#indicator-menu button[aria-haspopup]');await shot('layers');
  assert.equal(await evaluate("document.querySelectorAll('#indicator-menu [role=menu]').length"),2);
  await real('#indicator-menu [role=menu]:last-child button');
  assert.ok((await state()).view.layer>0);console.log('PASS hover, menu and layer command');
  await open('settings');await shot('arguments');
  assert.equal(await evaluate(q('#indicators-dialog')+'.open'),true);
  await real(tab('style'));await shot('style');assert.equal(await evaluate(q('#indicators-dialog')+'.dataset.page'),'style');
  await real('[data-option=labels]');
  await real(tab('visibility'));await shot('visibility');
  await real('.iv-range input[type=checkbox]');
  await real('.iv-footer>button:nth-last-child(2)');
  assert.equal((await state()).view.labels,undefined);console.log('PASS tab navigation and cancel');
  await open('settings');
  const [x,y]=await center('#indicator-heading');
  await mouse('mouseMoved',x,y);
  await mouse('mousePressed',x,y,true);await delay(60);await mouse('mouseMoved',x+28,y+10,true);await mouse('mouseMoved',x+55,y+20,true);await delay(80);await mouse('mouseReleased',x+55,y+20);
  await delay(240);
  assert.ok((await center('#indicator-heading'))[0]>x+20);
  await real(tab('style'));await real('[data-option=labels]');
  await real(tab('visibility'));await real('.iv-range input[type=checkbox]');
  await real('.iv-footer button[type=submit]');
  assert.equal((await state()).view.labels,false);
  assert.equal((await state()).view.ranges.m,false);
  assert.equal(await evaluate(q(last.trim())+'.dataset.hidden'),'true');
  await clickFrame('1h');await waitForChart();
  assert.equal(await evaluate(q(last.trim())+'.dataset.hidden'),'false');
  await shot('filtered');console.log('PASS drag, apply and interval filters');
  await open('more');await hover('#indicator-menu button[aria-haspopup]:nth-of-type(7)');
  await real('#indicator-menu [role=menu]:last-child button:last-child');
  assert.equal((await state()).view.side,'left');console.log('PASS left scale');
  await open('more');await hover('#indicator-menu button[aria-haspopup]:nth-of-type(6)');
  await real('#indicator-menu [role=menu]:last-child button:first-child');
  assert.equal((await state()).view.pane,'own');console.log('PASS pane change');
  const bounds = await evaluate("(()=>{const r=document.querySelector('#chart').getBoundingClientRect();return [r.x+r.width*.45,r.y+r.height*.22]})()");
  await clickTool('zone');
  await point(...bounds);await point(bounds[0]+90,bounds[1]+50);
  await until(async()=> (await saved()).length===1,'tree rectangle');
  await click('#objects-tab');await delay(330);await shot('before-tree');
  const id=(await state()).id;
  const itemSelector='#object-tree>.tree-indicator[data-indicator-id="'+id+'"]';
  const order=()=>evaluate("Array.from(document.querySelector('#object-tree').children,v=>v.dataset.indicatorId||v.dataset.objectId||v.dataset.folder)");
  const moveRow=async(target,direction)=>{
    const [sx,sy]=await center(itemSelector),[tx,ty]=await center(target);
    assert.ok(sx>0&&sy>0&&ty>0);
    await send('Input.setInterceptDrags',{enabled:true});
    let data;
    function receive(event){
      const packet=JSON.parse(event.data);
      if(packet.method==='Input.dragIntercepted')data=packet.params.data;
    }
    socket.addEventListener('message',receive);
    await mouse('mouseMoved',sx,sy);await mouse('mousePressed',sx,sy,true);await delay(80);
    for (const dx of [3,10,16])await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:sx+dx,y:sy,buttons:1,button:'left'});
    await until(()=>data,'start dragging indicator');
    socket.removeEventListener('message',receive);
    const dispatch=type=>send('Input.dispatchDragEvent',{type,x:tx,y:ty+direction*9,data});
    await dispatch('dragEnter');await dispatch('dragOver');await delay(60);
    const edge=await evaluate("document.querySelector('[data-tree-drop]')?.dataset.treeDrop");
    await dispatch('drop');await mouse('mouseReleased',tx,ty+direction*9);
    await send('Input.setInterceptDrags',{enabled:false});await delay(150);
    assert.equal(edge,direction===1?'after':'before');
  };
  await moveRow('#object-tree>.object-row',1);
  assert.equal((await order()).at(-1),id);
  await moveRow('#object-tree>.tree-indicator:first-child',-1);
  assert.equal((await order())[0],id);
  console.log('PASS native drag down past a drawing and up past an indicator');
  await evaluate(q(itemSelector)+'.focus()');
  await sendKey('ArrowDown',{code:'ArrowDown',altKey:true},itemSelector);await delay(120);
  assert.equal((await order())[1],id);
  await sendKey('ArrowUp',{code:'ArrowUp',altKey:true},itemSelector);await delay(120);
  assert.equal((await order())[0],id);
  console.log('PASS keyboard reorder');
  await click('#object-tree .object-select');await click('.tree-commands button:first-child');await delay(200);
  await moveRow('.tree-folder-header',1);
  assert.equal((await order()).at(-1),id);
  await moveRow('.tree-folder-header',-1);
  assert.equal((await order()).at(-2),id);
  // Finish in a non-default order so a missing persistence write fails on restart.
  await moveRow('.tree-folder-header',1);
  const expected=await order();
  assert.equal(expected.at(-1),id);
  assert.equal(await evaluate("document.querySelectorAll('.tree-folder .object-row').length"),1);
  console.log('PASS moving across a folder without changing its children',expected);
  await shot('tree');

  await delay(300);await shutDown();await launch();await waitForChart();
  assert.equal((await state()).view.ranges.m,false);assert.equal((await state()).view.pane,'own');
  await until(async()=> (await order()).length===expected.length,'tree restored');
  assert.deepEqual(await order(),expected);
  console.log('PASS restart and retained options and tree order',messages);
  assert.equal(messages.length,0);
}

async function exerciseStudies(){
  const q=selector=>'document.querySelector('+JSON.stringify(selector)+')';
  const click=selector=>evaluate(q(selector)+'.click()');
  const code=text=>evaluate('(()=>{const t=document.querySelector("#study-editor textarea");t.value='+JSON.stringify(text)+';t.dispatchEvent(new Event("input"));})()');
  const shot=async label=>{
    if(!process.env.ANALOGUE_SMOKE_SHOTS)return;
    await delay(350);
    const {data}=await send('Page.captureScreenshot');
    await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,label+'.png'),Buffer.from(data,'base64'));
  };
  const saved=()=>evaluate("JSON.parse(localStorage.getItem('chart-indicators'))");
  const count=()=>evaluate("document.querySelectorAll('.pane-indicator').length");
  await waitForChart();
  await send('Runtime.enable');
  const initial=await count();
  await click('#indicators');
  await click('[data-group=mine]');
  await shot('library-empty');
  await click('#study-new');
  await until(()=>evaluate("!document.querySelector('#study-editor').hidden"),'editor');
  await click('[data-act=run]');
  await shot('editor');
  assert.ok(await evaluate("document.querySelector('.study-lines').getBoundingClientRect().right<=document.querySelector('#study-editor textarea').getBoundingClientRect().left"));
  assert.equal(await count(),initial+1);
  const reading=()=>evaluate("document.querySelector('.pane-indicator:last-child output').textContent");
  await until(reading,'study close series');
  const last=await reading();
  console.log('plot(close)',last);
  const pineExamples=[
    'indicator("MACD", timeframe="", timeframe_gaps=true)\nsrc=input(close)\n[m,s,h]=ta.macd(src,12,26,9)\nplot(m)\nplot(s)\nplot(h,style=plot.style_columns,color=h>=0?color.teal:color.red)',
    'indicator("Bands",overlay=true)\n[_,u,l]=ta.bb(close,20,2)\nplot(u,color=color.new(color.blue,30))\nplot(l)',
    'indicator("Supertrend",overlay=true)\n[st,d]=ta.supertrend(3,10)\nplot(st,color=d<0?color.green:color.red)'
  ];
  for(const sample of pineExamples){
    await code(sample);await click('[data-act=run]');
    await until(async()=> (await saved()).at(-1)?.study?.source===sample,'Pine source applied');
    await until(async()=>!!await reading()&&await reading()!==last,'Pine output');
    assert.equal(await count(),initial+1);
    console.log('PASS',sample.split('\n')[0],await reading());
  }
  await code('indicator("Линия")\nplot(close)');
  await click('[data-act=run]');
  await until(async()=>await reading()===last,'restore close before invalid formula');
  await code('indicator("Test")\nplot(ta.bad(close))');
  await click('[data-act=run]');
  assert.match(await evaluate(q('.study-note')+'.textContent'),/Строка 2/);
  assert.equal(await reading(),last);
  const src='//@version=6\nindicator("Канал", overlay=true)\nn = input.int(12,"Период", minval=1)\nplot(ta.ema(high,n), "Верх", color=color.blue, linewidth=2)\nplot(ta.ema(low,n), "Низ", color=color.red, linewidth=2)';
  await code(src);
  await sendKey('s',{code:'KeyS',ctrlKey:true},'#study-editor textarea');
  await click('#study-prompt button:last-child');
  await until(()=>evaluate("!!localStorage.getItem('analogue-study-library-v1')"),'save');
  await click('[data-act=run]');
  assert.equal(await count(),initial+1);
  assert.equal((await saved()).at(-1).study.source,src);
  await shot('channel');
  await click('[data-act=menu]');
  await evaluate("document.querySelectorAll('.study-menu button')[4].click()");
  assert.equal(await evaluate(q('.workspace')+'.dataset.editor'),'bottom');
  await click('[data-act=menu]');
  await evaluate("document.querySelectorAll('.study-menu button')[4].click()");
  assert.equal(await evaluate(q('.workspace')+'.dataset.editor'),'right');
  await code('indicator("Линия", overlay=true)\nplot(close)');
  await sendKey('Enter',{code:'Enter',ctrlKey:true},'#study-editor textarea');
  await until(async()=>await reading()===last,'same-pane update to close');
  await code(src);
  await click('[data-act=run]');
  await until(async()=>!!await reading()&&await reading()!==last,'EMA recalculation');
  await click('[data-act=close]');
  await click('.pane-indicator:last-child [data-indicator-action=settings]');
  await evaluate(q('.indicator-row input[type=number]')+'.value=8');
  await click('.indicator-row button[type=submit]');
  assert.equal((await saved()).at(-1).study.settings.n,8);
  await click('#indicators');await click('[data-group=mine]');
  await click('.study-entry button:first-child');
  await click('[data-group=fav]');
  await shot('favorites');
  for(let i=0;i<10;i++)await click('.study-add');
  await click('#indicator-close');
  assert.equal(await count(),initial+11);
  await delay(450);
  await shutDown();await launch();await waitForChart();
  assert.equal(await count(),initial+11);
  assert.equal((await saved())[initial].study.settings.n,8);
  await click('#indicators');await click('[data-group=built]');
  for(let i=0;i<9;i++)await click('.study-entry:last-child .study-add');
  await click('#indicator-close');
  await delay(500);
  assert.equal(await count(),initial+20);
  await click('.collapse-studies');
  assert.ok(await evaluate("document.querySelectorAll('.pane-indicator[hidden]').length>=11"));
  await shot('many');
  await click('.collapse-studies');
  assert.ok(await evaluate("document.querySelector('#chart canvas').height>0"));
  await click('#indicators');await click('[data-group=active]');
  await click('.indicator-row:last-child [data-remove]');
  await click('#indicator-close');
  assert.equal(await count(),initial+19);
  console.log('PASS custom pane, compile failure recovery, overlay replacement, settings, favorites, 11 copies on restart, 9 more volumes, removal',messages);
}

async function exerciseMapper(){
  await waitForChart();
  const click=async selector=>{
    const clicked=await evaluate("(()=>{const el=document.querySelector("+JSON.stringify(selector)+");el?.click();return !!el})()");
    if(!clicked)throw Error('Missing '+selector+' · '+messages.join(' | '));
    await delay(200);
  };
  const form='#indicators-dialog .iv-form';
  const saved=()=>evaluate("JSON.parse(localStorage.getItem('chart-indicators')).filter(i=>i.kind==='MAPPER')");
  const open=()=>click('.pane-indicator:last-child [data-indicator-action=settings]');
  const tab=id=>click(form+' button[data-page='+id+']');
  const change=(name,value)=>evaluate(`(()=>{const el=document.querySelector('.iv-form [name=${name}]');el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  async function shot(selector,name){
    if(!process.env.ANALOGUE_SMOKE_SHOTS)return;
    await delay(350);
    const clip=await evaluate(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();
      return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()`);
    const {data}=await send('Page.captureScreenshot',{clip});
    await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,'mapper-'+name+'.png'),Buffer.from(data,'base64'));
  }
  await evaluate(`(()=>{
    const proto=CanvasRenderingContext2D.prototype,draw=proto.fillText;
    window.mapperText=new Set();
    proto.fillText=function(text,...args){
      if(['HH','HL','LL','LH','bos','mbos'].includes(text))window.mapperText.add(text);
      return draw.call(this,text,...args);
    };
  })()`);
  const add=async()=>{
    await click('#indicators');await click('[data-study=MAPPER] .study-add');await click('#indicator-close');
  };
  await add();
  assert.equal((await saved())[0].length,5);
  await shot('.chart-content','pane');
  await until(()=>evaluate("window.mapperText.size>=2"),'structure labels on canvas');
  console.log('PASS price chart labels',await evaluate('[...window.mapperText]'));
  await open();await shot('#indicators-dialog','args');
  assert.equal(await evaluate("document.querySelector('#indicators-dialog [name=depth]')===null"),true);
  await change('size','0');await click(form+' [type=submit]');
  assert.ok(await evaluate("document.querySelector('#indicators-dialog').open"));
  await change('size','4');await change('length','3');await change('marker','triangle');
  await change('abbreviations','badge');await change('breaks','dash');await click(form+' [name=labels]');
  await tab('style');await shot('#indicators-dialog','style');
  await tab('visibility');await shot('#indicators-dialog','visibility');
  await click(form+' [type=submit]');
  const [data]=await saved();
  assert.equal(data.mapper.labels,true);assert.equal(data.mapper.marker,'triangle');
  assert.equal(data.mapper.depth,undefined);assert.equal(data.mapper.size,4);assert.equal(data.mapper.breaks,'dash');
  assert.equal(data.mapper.abbreviations,'badge');assert.equal(data.length,3);
  await shot('.chart-content','edited');
  console.log('PASS unlimited history, size validation, tabs and styles',await evaluate('[...window.mapperText]'));
  await open();await click(form+' [name=internal]');await click('#indicator-close');
  assert.deepEqual((await saved())[0],data);
  await add();assert.equal((await saved())[1].length,5);
  await open();
  // Delayed close from the gallery must not tear down the new settings form.
  await evaluate("document.querySelector('#indicators-dialog').dispatchEvent(new Event('close'))");
  await click(form+' [name=internal]');await tab('style');
  await click(form+' [name=lines]');await click(form+' [type=submit]');
  const both=await saved();
  assert.deepEqual(both[0],data);assert.equal(both[1].mapper.internal,false);assert.equal(both[1].mapper.lines,false);
  await click('#intervals [data-interval="15m"]');await waitForChart();
  await shutDown();await launch();await waitForChart();
  assert.deepEqual(await saved(),both);
  assert.equal(messages.length,0,messages.join(' '));
  console.log('PASS cancel, two independent instances, switching interval and restart');
}

async function exerciseRsi(){
  await waitForChart();
  const click=async selector=>{await evaluate("document.querySelector("+JSON.stringify(selector)+").click()");await delay(200);};
  const form='#indicators-dialog .iv-form';
  const values='.pane-indicator:last-child .pane-indicator-value span';
  const count=()=>evaluate("document.querySelectorAll("+JSON.stringify(values)+").length");
  const saved=()=>evaluate("JSON.parse(localStorage.getItem('chart-indicators')).at(-1)");
  const open=()=>click('.pane-indicator:last-child [data-indicator-action=settings]');
  const tab=id=>click(form+' button[data-page='+id+']');
  async function shot(selector,name){
    await delay(350);
    const clip=await evaluate(`(()=>{const el=document.querySelector('${selector}'),r=el.getBoundingClientRect();
      return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()`);
    if(process.env.ANALOGUE_SMOKE_SHOTS){
      const {data}=await send('Page.captureScreenshot',{clip});
      await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,'rsi-'+name+'.png'),Buffer.from(data,'base64'));
    }
  }
  async function change(name,value){
    await evaluate(`(()=>{const el=document.querySelector('.iv-form [name=${name}]');el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  }
  await click('#indicators');await click('[data-study=RSI] .study-add');await click('#indicator-close');
  await shot('.chart-content','pane');
  await until(async()=>await count()===2,'RSI and MA legend values');
  assert.equal(await evaluate("document.querySelectorAll('.study-scale-marks span:not([hidden])').length"),2);
  console.log('PASS default RSI and MA values and badges');
  const center=await middle('#chart');
  const readRsi=()=>evaluate("document.querySelector("+JSON.stringify(values)+")?.textContent");
  await mouse('mouseMoved',center.x-70,center.y);
  await delay(150);
  const firstValue=await readRsi();
  await mouse('mouseMoved',center.x+70,center.y);
  await until(async()=>!!firstValue&&!!await readRsi()&&await readRsi()!==firstValue,'RSI updates on another candle');
  console.log('PASS crosshair RSI',firstValue,await readRsi());
  await open();await shot('#indicators-dialog','args');
  await change('source','hl2');await change('length','9');await change('ma','BB');
  await change('deviation','2.5');await click(form+' [name=divergence]');
  await tab('style');await shot('#indicators-dialog','style');
  await change('level0','78');await change('level1','90');
  await click(form+' [type=submit]');
  assert.ok(await evaluate("document.querySelector('#indicators-dialog').open"));
  await change('level1','50');await click(form+' [name=visible5]');
  await tab('visibility');await shot('#indicators-dialog','visibility');
  await click(form+' [type=submit]');
  const data=await saved();
  assert.equal(data.rsi.source,'hl2');assert.equal(data.rsi.ma,'BB');
  assert.equal(data.rsi.divergence,true);assert.equal(data.rsi.deviation,2.5);
  assert.deepEqual(data.rsi.levels,[78,50,30]);assert.deepEqual(data.view.muted,[5]);
  console.log('PASS source, smoothing, deviation, invalid bands, style, visibility tab');
  await open();await change('length','27');await delay(300);await click('#indicator-close');
  assert.deepEqual(await saved(),data);
  await shutDown();await launch();await waitForChart();
  assert.deepEqual(await saved(),data);
  await until(async()=>await count()===2,'RSI values after restart');
  console.log('PASS cancel and restart');
  await open();await change('ma','none');await click(form+' [type=submit]');
  await until(async()=>await count()===1,'disabled smoothing');
  console.log('PASS smoothing off');
}

async function exercisePaneControls(){
  await waitForChart();
  const bar='.chart-content .pane-buttons[data-pane="volume"]';
  const geometry=selector=>evaluate("document.querySelector("+JSON.stringify(selector)+").getBoundingClientRect().toJSON()");
  const click=async selector=>{
    const p=await middle(selector);
    await mouse('mouseMoved',p.x,p.y);await delay(100);
    assert.ok(await evaluate("document.querySelector("+JSON.stringify(selector)+").contains(document.elementFromPoint("+p.x+","+p.y+"))"),selector);
    await point(p.x,p.y);await delay(250);
  };
  const action=async(key,root=bar)=>{
    await click(root+' [data-pane-action='+key+']');
    await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
  };
  const volume='.chart-content [data-indicator-scale="volume"]';
  const base=await geometry(volume);
  assert.ok(await evaluate("!!document.querySelector("+JSON.stringify(bar)+")"),'Volume pane buttons');
  const hover=async sel=>{
    const box=await geometry(sel);
    await mouse('mouseMoved',box.left-100,box.top+12);await delay(100);
  };
  await hover(volume);
  assert.ok(await evaluate("document.querySelector("+JSON.stringify(bar)+").matches('[data-hover]')"));
  await action('up');
  assert.ok((await geometry(volume)).top<base.top-40);
  await action('down');
  assert.ok(Math.abs((await geometry(volume)).top-base.top)<2);
  console.log('PASS hover, move above and below price');
  await action('collapse');
  assert.ok(Math.abs((await geometry(volume)).height-28)<2);
  await action('restore');
  assert.ok(Math.abs((await geometry(volume)).height-base.height)<2);
  await action('maximize');
  assert.ok((await geometry(volume)).height>base.height+80);
  await action('restore');
  assert.ok(Math.abs((await geometry(volume)).height-base.height)<2);
  console.log('PASS collapse, maximize and restore');
  const x=Math.round(base.left-125), y=Math.round(base.top-1);
  await mouse('mouseMoved',x,y);await mouse('mousePressed',x,y,true);
  for(let i=1;i<=5;i++){await mouse('mouseMoved',x,y-i*10,true);await delay(40);}
  await mouse('mouseReleased',x,y-50);await delay(400);
  const height=(await geometry(volume)).height;
  assert.ok(height>base.height+25,'resize '+height);
  await hover(volume);await action('up');
  await shutDown();await launch();await waitForChart();await delay(400);
  const after=await geometry(volume);
  assert.ok(after.top<base.top-40 && Math.abs(after.height-height)<2,JSON.stringify({height,after}));
  console.log('PASS drag separator, retain height and order on restart');
  await click('#indicators');await click('[data-study=RSI] .study-add');await click('#indicator-close');
  const rsi='.chart-content .pane-buttons:not([data-pane=volume])';
  await action('up',rsi);
  assert.ok((await geometry(rsi)).top>(await geometry(bar)).top);
  await action('up',rsi);
  assert.ok((await geometry(rsi)).top<(await geometry(bar)).top);
  console.log('PASS RSI moves one neighbor per click');
  await click('#layout-button');await click('#layout-menu [data-layout=c11]');
  await until(()=>evaluate("!!document.querySelector('.other-chart .pane-buttons')"),'companion');
  await until(()=>evaluate("document.querySelector('.other-chart .chart-legend').textContent && !document.querySelector('.other-chart .panel-wait').textContent"),'companion candles');
  await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
  const other=bar.replace('.chart-content','.other-chart');
  await action('collapse',other);
  assert.ok((await geometry(volume)).height>30);
  assert.ok((await geometry(volume.replace('.chart-content','.other-chart'))).height<30);
  await action('restore',other);
  await action('remove',other);
  assert.equal(await evaluate("document.querySelectorAll('.other-chart .pane-buttons').length"),1);
  assert.equal(await evaluate("document.querySelectorAll('.chart-content .pane-buttons').length"),2);
  console.log('PASS companion controls and local deletion');
  await action('remove',rsi);
  assert.equal(await evaluate("document.querySelectorAll('.chart-content .pane-buttons').length"),1);
  console.log('PASS primary deletion');
}

async function exerciseFavorites() {
  await waitForChart();
  const rack="document.querySelector('#favorites-rack')";
  const order=()=>evaluate("[...document.querySelectorAll('#favorites [data-tool]')].map(b=>b.dataset.tool)");
  const click=async selector=>{await evaluate("document.querySelector("+JSON.stringify(selector)+").click()");await delay(60);};
  const {w,h}=await evaluate("({w:innerWidth,h:innerHeight})");
  const rect=()=>evaluate(rack+".getBoundingClientRect().toJSON()");
  const start=await rect();
  assert.ok(start.height<=36 && start.width>100,JSON.stringify(start));
  assert.equal(await evaluate("!!document.querySelector('#favorites-dock-action')"),false);
  console.log('PASS compact floating toolbar',start.width,start.height);
  async function drag(x,y) {
    const p=await middle('#favorites-move');
    await mouse('mouseMoved',p.x,p.y);await mouse('mousePressed',p.x,p.y,true);
    await mouse('mouseMoved',x,y,true);await mouse('mouseReleased',x,y);await delay(150);
    const b=await rect();
    assert.ok(b.left>=0 && b.right<=w+1 && b.top>=0 && b.bottom<=h+1,JSON.stringify(b));
    assert.equal(await evaluate(rack+".contains(document.elementFromPoint("+ (b.left+10)+","+(b.top+15)+"))"),true);
    return b;
  }
  assert.ok((await drag(120,12)).top<6);
  assert.ok((await drag(12,245)).left<6);
  const side=await drag(w-25,260);
  assert.ok(side.right>w-5);
  console.log('PASS tabs, left rail, right sidebar');
  await drag(180,135);
  const before=await order();
  const a=await middle('#favorites button:first-child'),b=await middle('#favorites button:nth-child(3)');
  await mouse('mousePressed',a.x,a.y,true);await mouse('mouseMoved',b.x+6,b.y,true);await mouse('mouseReleased',b.x+6,b.y);
  assert.equal((await order())[2],before[0]);
  console.log('PASS reorder');
  await click('#favorites-toggle');
  assert.equal(await evaluate(rack+'.hidden'),true);
  await click('#tools-menu-button');
  const star='#tools-list [data-favorite='+before[0]+']';
  await click(star);
  assert.ok(!(await order()).includes(before[0]));
  await click(star);
  assert.equal((await order()).at(-1),before[0]);
  assert.equal(await evaluate(rack+'.hidden'),false);
  await click('#tools-menu-button');
  console.log('PASS star remove/add and show hidden rack');
  const saved=await order();
  await sendKey('ArrowRight',{},'#favorites-move');
  const pos=await rect();
  assert.ok(pos.x>180);
  await shutDown();await launch();await waitForChart();
  assert.deepEqual(await order(),saved);
  assert.ok(Math.abs((await rect()).x-pos.x)<2);
  console.log('PASS keyboard movement and restart');
  await evaluate("localStorage.setItem('favorite-toolbar-placement',JSON.stringify({position:null,visible:true}));localStorage.setItem('drawing-favorites','[]')");
  await shutDown();await launch();await waitForChart();
  assert.equal(await evaluate(rack+'.hidden'),true);
  await click('#favorites-toggle');
  assert.equal(await evaluate("document.querySelector('#tools-menu').hidden"),false);
  await click(star);
  assert.equal(await evaluate(rack+'.hidden'),false);
  await click(star);
  assert.equal(await evaluate(rack+'.hidden'),true);
  console.log('PASS old docked profile, empty list, first and last star');
}

async function exerciseMenus() {
  await waitForChart();
  const click=async selector=>{await evaluate("document.querySelector("+JSON.stringify(selector)+").click()");await delay(120);};
  async function check(selector,name) {
    await delay(240);
    const box=await evaluate(`(()=>{
      const d=document.querySelector('${selector}'),s=getComputedStyle(d),b=d.getBoundingClientRect();
      return {color:s.backgroundColor,blur:s.backdropFilter,radius:s.borderRadius,overflow:d.scrollWidth-d.clientWidth,
        visible:b.width>0 && b.height>0 && b.left>=0 && b.top>=0 && b.right<=innerWidth+1 && b.bottom<=innerHeight+1,
        clip:{x:b.x,y:b.y,width:b.width,height:b.height,scale:1}};
    })()`);
    const {clip,...actual}=box;
    if(process.env.ANALOGUE_SMOKE_SHOTS && actual.visible){
      const {data}=await send('Page.captureScreenshot',{clip});
      await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,name+'.png'),Buffer.from(data,'base64'));
    }
    assert.deepEqual(actual,{color:'rgba(47, 47, 47, 0.85)',blur:'blur(16px)',radius:'12px',overflow:0,visible:true},name);
    console.log('PASS',name);
  }
  async function catalogs(size){
    await click('#symbol-picker-button');
    await check('#quick-picker','search'+size);
    await click('[data-market-filter=spot]');
    assert.equal(await evaluate("document.querySelector('[data-market-filter=spot]').ariaPressed"),'true');
    await click('.picker-close');
    await click('#indicators');
    await check('#indicators-dialog','indicators'+size);
    await click('#indicators-dialog [data-group=fav]');
    assert.equal(await evaluate("document.querySelector('#indicators-dialog [data-group=fav]').ariaPressed"),'true');
    await click('#indicator-close');
  }
  await catalogs('');
  for(const [button,id] of [['workspaces-button','workspaces-dialog'],['chart-shortcuts-button','chart-shortcuts'],['interval-picker-button','interval-picker']]){
    await click('#'+button);
    await check('#'+id,id);
    await evaluate("document.querySelector('#"+id+"').close()");
  }
  await click('#layout-button');
  await check('#layout-menu','layout');
  await click('#layout-button');
  await click('#tools-menu-button');
  await check('#tools-menu','tools');
  await click('#tools-menu-button');
  await send('Emulation.setDeviceMetricsOverride',{width:800,height:570,deviceScaleFactor:1,mobile:false});
  await delay(400);
  await catalogs('-compact');
}

async function exerciseSettings() {
  await waitForChart();
  const click=async selector=>{await evaluate("document.querySelector("+JSON.stringify(selector)+").click()");await delay(100);};
  async function check(id,label){
    await delay(240);
    const box=await evaluate(`(()=>{
      const d=document.querySelector('#${id}[open]');
      const s=getComputedStyle(d), b=d.getBoundingClientRect();
      const f=d.querySelector('footer,.dialog-actions').getBoundingClientRect();
      return {color:s.backgroundColor,blur:s.backdropFilter,radius:s.borderRadius,
        backdrop:getComputedStyle(d,'::backdrop').backgroundColor,
        visible:b.left>=0 && b.top>=0 && b.right<=innerWidth && b.bottom<=innerHeight && f.height>0 && f.bottom<=b.bottom+1,
        overflow:[...d.querySelectorAll('.appearance-body,.inspector-scroll,.iv-body,.settings-scroll,.dialog-actions,[role=tablist]')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className),
        clip:{x:b.x,y:b.y,width:b.width,height:b.height,scale:1}};
    })()`);
    const {clip,...actual}=box;
    if(process.env.ANALOGUE_SMOKE_SHOTS) {
      const {data}=await send('Page.captureScreenshot',{clip});
      await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,label+'.png'),Buffer.from(data,'base64'));
    }
    assert.deepEqual(actual,{color:'rgba(47, 47, 47, 0.85)',blur:'blur(16px)',radius:'12px',backdrop:'rgba(0, 0, 0, 0)',visible:true,overflow:[]});
    console.log('PASS',label);
  }
  await click('#appearance');
  for(const index of [0,1,2]) {
    await click('#appearance-tab-'+index);
    await check('appearance-dialog','chart-'+index);
  }
  await click('.appearance-cancel');
  await click('#watchlist-edit');
  await check('watchlist-dialog','watchlist');
  await click('#watchlist-dialog header button');
  await click('.pane-indicator [data-indicator-action=settings]');
  await check('indicators-dialog','indicator');
  await click('#indicator-close');
  await send('Emulation.setDeviceMetricsOverride',{width:800,height:570,deviceScaleFactor:1,mobile:false});
  await delay(450);
  await click('#appearance');
  await check('appearance-dialog','chart-small');
  await click('.appearance-apply');
  const {x,y}=await middle('#chart');
  await clickTool('zone');await point(x-110,y-70);await point(x+90,y+30);
  await until(async()=>(await saved()).some(d=>d.kind==='zone'),'rectangle saved');
  await delay(300);
  if(!await evaluate("document.querySelector('#edit-object').offsetWidth")) await point(x-110,y-30);
  await click('#edit-object');
  await check('object-dialog','rectangle');
  await click('#tab-text');
  await check('object-dialog','rectangle-text');
  await click('#cancel-object-edit');
  await click('#object-crossing');
  await check('alert-editor','alert');
  await evaluate("document.querySelectorAll('#alert-form details').forEach(e=>e.open=true)");
  await check('alert-editor','alert-expanded');
  await click('#alert-cancel');
  await click('#watchlist-edit');
  await check('watchlist-dialog','watchlist-small');
  await click('#watchlist-cancel');
  for(const kind of ['fibRetracement','longPosition','shortPosition']) {
    await clickTool(kind);
    await point(x-85,y-45);
    await delay(250);
    if(!(await saved()).some(d=>d.kind===kind)) await point(x+90,y+45);
    await until(async()=>(await saved()).some(d=>d.kind===kind),kind+' saved');
    await delay(300);
    await click('#edit-object');
    assert.equal(await evaluate("document.querySelector('#object-dialog').dataset.kind"),kind);
    await check('object-dialog',kind);
    await click('#cancel-object-edit');
  }
  assert.equal(await evaluate("document.querySelectorAll('dialog[open]').length"),0);
}

async function exerciseSnapshot() {
  await send('Runtime.enable');
  await waitForChart();
  const click=async selector=>{
    const {x,y}=await middle(selector);
    await point(x,y);
    await delay(180);
  };
  for (const study of ['RSI','MAPPER']) {
    await click('#indicators');
    await evaluate("document.querySelector('[data-study="+study+"] .study-add').click()");
    await click('#indicator-close');
  }
  await until(()=>evaluate("document.querySelectorAll('.study-scale-marks span:not([hidden])').length>=2"),'RSI labels');
  const center=await middle('#chart');
  await clickTool('zone');
  await point(center.x-150,center.y-100);
  await point(center.x+100,center.y+10);
  await point(center.x-190,center.y-120);
  await until(async()=>(await saved()).some(d=>d.kind==='zone'),'rectangle saved');
  const state=await saved();
  await evaluate(`window.printedText=[];const paintText=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(text,...args){
      if (!this.canvas.isConnected && this.canvas.width>900) window.printedText.push(text);
      return paintText.call(this,text,...args);
    };`);
  async function check(name) {
    const status=await until(()=>evaluate("document.querySelector('#snapshot-result:not([hidden])')?.textContent"),'snapshot result');
    assert.ok(status.startsWith('Снимок сохранён в '),status);
    const path=status.slice('Снимок сохранён в '.length);
    assert.equal(dirname(path).toLowerCase(),profile.toLowerCase());
    const bytes=await readFile(path);
    assert.equal(bytes.subarray(1,4).toString(),'PNG');
    const size=await evaluate("(()=>{const r=document.querySelector('#chart').getBoundingClientRect();return [(Math.round(r.width)+20)*3,(Math.round(r.height)+73)*3]})()");
    assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20)],size);
    assert.ok(bytes.length>20000);
    if(process.env.ANALOGUE_SMOKE_SHOTS)await writeFile(join(process.env.ANALOGUE_SMOKE_SHOTS,name+'.png'),bytes);
    console.log('PASS',name,size,basename(path));
  }
  await click('#snapshot');
  assert.ok(await evaluate("document.querySelector('#snapshot-menu').matches(':popover-open')"));
  await click('#snapshot-save');
  await check('snapshot');
  const text=await evaluate('window.printedText');
  assert.ok(text.some(t=>String(t).includes('RSI')) && text.some(t=>String(t).includes('Structure Mapper')),text.slice(-15).join('|'));
  assert.ok(text.some(t=>['HH','HL','LL','LH'].includes(t)) && text.length>20);
  assert.deepEqual(await saved(),state);
  console.log('PASS chart labels, mapper points and unchanged drawings');
  await click('#layout-button');await click('#layout-menu [data-layout=c11]');
  await until(()=>evaluate("document.querySelector('.other-chart .chart-legend')?.textContent"),'split ready');
  await click('.other-chart canvas');await waitForChart();await delay(400);
  assert.ok(await evaluate("getComputedStyle(document.querySelector('.chart-content'),'::after').boxShadow.includes('1px')"));
  const active=await middle('#chart');
  await mouse('mouseMoved',active.x,active.y);
  await delay(150);
  const legend=await evaluate("document.querySelector('#ohlc').textContent");
  await sendKey('s',{code:'KeyS',ctrlKey:true,altKey:true},'#chart');
  await check('snapshot-split');
  assert.equal(await evaluate("document.querySelector('#ohlc').textContent"),legend);
  console.log('PASS split active outline, keyboard export and preserved inspection');
  await checkSnapshotMenu();
  assert.deepEqual(messages,[]);
}

async function checkSnapshotMenu() {
  await waitForChart();
  const click=async selector=>{
    const {x,y}=await middle(selector);
    await point(x,y);
    await delay(150);
  };
  for (const width of [1280,1200,1150,1101,800]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:570,deviceScaleFactor:1,mobile:false});
    await delay(350);
    if(width===800)await until(()=>evaluate("!document.getElementById('header-more').hidden"),'compact header');
    await click('#snapshot');
    const boxes=await evaluate(`['#snapshot','#snapshot-menu','#sidebar-toggle'].map(selector=>{
      const r=document.querySelector(selector).getBoundingClientRect();
      return [selector,r.left,r.right,r.width>0 && r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight];
    })`);
    assert.ok(boxes.every(box=>box.at(-1)),'snapshot controls at '+width+' '+JSON.stringify(boxes));
    await click('#snapshot');
  }
  console.log('PASS snapshot menu at 1280, 1200, 1150, 1101 and 800 pixels');
}

async function exerciseTouchTools() {
  await waitForChart();
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
  const scale = await middle('#chart [data-price-scale]');
  const p = {x:scale.x-210,y:scale.y};
  const finger = (id,x,y)=>({id,x,y});
  const touch = (type,touchPoints)=>send('Input.dispatchTouchEvent',{type,touchPoints});
  const tap = async (x,y)=>{ await touch('touchStart',[finger(0,x,y)]); await touch('touchEnd',[]); await delay(380); };
  await clickTool('triangle');
  await evaluate(`window.gestureLog = []; for (const kind of ['touchstart','touchend','click']) {
    document.addEventListener(kind,e=>window.gestureLog.push([kind,e.target.tagName,e.target.id,e.target.className]),true);
  }`);
  await tap(p.x-60,p.y+45); await tap(p.x+30,p.y-40); await tap(p.x+80,p.y+55);
  try {
    await until(async()=>(await saved()).some(item=>item.kind==='triangle' && item.anchors.length===3),'triangle with touch');
  } catch (error) {
    console.log(await evaluate("JSON.stringify({gestures:window.gestureLog,active:[...document.querySelectorAll('[data-tool][aria-pressed=true]')].map(e=>e.dataset.tool),status:document.querySelector('#status').textContent})"));
    console.log(await saved());
    throw error;
  }
  console.log('PASS triangle placed with three taps');
  await clickTool('polyline');
  await tap(p.x-65,p.y-45); await tap(p.x+40,p.y+30);
  assert.ok(await evaluate("document.querySelector('#touch-finish-drawing').checkVisibility()"));
  const done=await middle('#touch-finish-drawing');
  await tap(done.x,done.y);
  await until(async()=>(await saved()).some(item=>item.kind==='polyline' && item.anchors.length===2),'polyline completed with touch');
  console.log('PASS polyline finished without a keyboard');
  await clickTool('brush');
  await touch('touchStart',[finger(0,p.x-70,p.y)]);
  for (let i=1;i<=5;i++) await touch('touchMove',[finger(0,p.x-70+20*i,p.y+13*(i%2))]);
  await touch('touchEnd',[]);
  await until(async()=>(await saved()).some(item=>item.kind==='brush' && item.anchors.length>2),'brush stroke');
  console.log('PASS touch brush stroke is retained');

  const snapshot = () => evaluate(`(() => {
    document.querySelector('#chart-type').dispatchEvent(new Event('change'));
    return JSON.parse(localStorage.getItem('workspace-chart-tabs')).tabs[0].view;
  })()`);
  const before = await snapshot();
  await installAxisSample();
  const pinch = async (x,y,axis)=>{
    const points=offset=>axis ? [finger(0,x,y-offset),finger(1,x,y+offset)] : [finger(0,x-offset,y),finger(1,x+offset,y)];
    await touch('touchStart',points(13));
    for (const offset of [18,23,30,36]) await touch('touchMove',points(offset));
    await touch('touchEnd',[]);
    await delay(450);
  };
  await pinch(p.x,p.y,false);
  const afterPlot = await snapshot();
  assert.ok(afterPlot.zoom > before.zoom,`two-finger plot zoom ${before.zoom} → ${afterPlot.zoom}`);
  assert.equal((await saved()).filter(item=>item.kind==='brush').length,1,'pinch does not save a stray brush stroke');
  const finishBrush = await middle('#touch-finish-drawing');
  await tap(finishBrush.x,finishBrush.y);
  const zoom = (await snapshot()).zoom;
  const beforeAxis = await evaluate("window.axisSample('#chart','price').slope");
  await pinch(scale.x,scale.y,true);
  const afterAxis = await evaluate("window.axisSample('#chart','price').slope");
  assert.equal((await snapshot()).zoom,zoom,'axis pinch keeps time zoom');
  assert.ok(afterAxis > 0 && afterAxis < beforeAxis,`axis zoom changes price scale ${beforeAxis} → ${afterAxis}`);
  console.log('PASS plot pinch zooms time, scale pinch stretches price without changing time scale');
  assert.deepEqual(new Set(await evaluate('window.market.drawingInstruments()')),new Set(['demo:BTCUSDT']));
  await shutDown(); await launch(); await waitForChart();
  assert.equal((await saved()).filter(item=>['triangle','polyline','brush'].includes(item.kind)).length,3);
  console.log('PASS new drawings survive app restart');
}

async function exerciseDrawingGroupsAndLanguage() {
  await send('Runtime.enable');
  await waitForChart();
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const group = id=>`#tool-groups [data-draw-group="${id}"]`;
  const current = id=>evaluate(`document.querySelector('${group(id)} .tool-group-current').dataset.tool`);
  const menuOpen = ()=>evaluate("!document.getElementById('tools-menu').hidden");
  assert.equal(await evaluate('document.documentElement.lang'),'en');
  assert.equal(await evaluate("getComputedStyle(document.getElementById('language-button')).getPropertyValue('-webkit-app-region')"),'no-drag');
  assert.equal(await evaluate("!!document.querySelector('.drawing-toolbar > #tools-menu-button, #position-tools')"),false);
  assert.equal(await evaluate("document.getElementById('tools-menu-button').getAttribute('aria-label')"),'Drawing tools');
  assert.equal(await evaluate("document.getElementById('status').textContent.trim()"),'Demo data · simulated candles');

  await click(group('measure')+' .tool-group-options');
  assert.equal(await evaluate("document.querySelectorAll('#tools-list [data-tool=longPosition], #tools-list [data-tool=shortPosition]').length"),2);
  await click(group('measure')+' .tool-group-options');
  const gear = await middle('.rail-options-button');
  await point(gear.x,gear.y);
  const search = await middle('#tools-menu-button');
  await point(search.x,search.y);
  assert.equal(await evaluate("document.activeElement.id"),'tool-search');

  await click(group('fib')+' .tool-group-options');
  assert.equal(await menuOpen(),true);
  assert.equal(await evaluate("!!document.querySelector('#tools-list [data-tool=regressionTrend]')"),false);
  await click('#tools-list [data-tool=fibSpiral]');
  assert.equal(await menuOpen(),false);
  assert.equal(await current('fib'),'fibSpiral');
  await click(group('lines')+' .tool-group-options');
  await click('#tools-list [data-tool=regressionTrend]');
  assert.equal(await current('lines'),'regressionTrend');
  await click(group('fib')+' .tool-group-current');
  assert.equal(await evaluate(`document.querySelector('${group('fib')} .tool-group-current').ariaPressed`),'true');
  assert.equal(await menuOpen(),false);
  await click(group('lines')+' .tool-group-current');
  assert.equal(await evaluate(`document.querySelector('${group('lines')} .tool-group-current').ariaPressed`),'true');
  assert.equal(await current('fib'),'fibSpiral');
  console.log('PASS group arrows filter their own menu and icons reselect independently');

  const plot = await middle('#chart');
  await clickTool('ghostFeed');
  await point(plot.x-105,plot.y+40); await point(plot.x+120,plot.y-35);
  await until(async()=>(await saved()).some(item=>item.kind==='ghostFeed'),'saved ghost projection');
  await clickTool('chartPublication');
  await evaluate(`(() => {
    const url = document.querySelector('dialog[open] input[type=url]');
    url.value='https://example.com/market-notes';
    url.form.requestSubmit();
  })()`);
  await until(()=>evaluate("!document.querySelector('dialog[open] input[type=url]')"),'publication dialog closed');
  await point(plot.x-80,plot.y+10);
  await until(async()=>(await saved()).some(item=>item.attachment==='https://example.com/market-notes'),'saved publication link');

  const png = join(profile,'test-attachment.png');
  await writeFile(png,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'));
  await send('Page.enable');
  await send('Page.setInterceptFileChooserDialog',{enabled:true});
  await clickTool('chartImage');
  const dom = await send('DOM.getDocument');
  const {nodeId} = await send('DOM.querySelector',{nodeId:dom.root.nodeId,selector:'#chart-image-file'});
  assert.ok(nodeId,'local image picker');
  await send('DOM.setFileInputFiles',{nodeId,files:[png]});
  try {
    await until(()=>evaluate("document.querySelector('#chart').classList.contains('drawing')"),'image placement tool');
  } catch (error) {
    console.log(await evaluate("document.getElementById('status').textContent"));
    throw error;
  }
  await point(plot.x-120,plot.y-80); await point(plot.x-20,plot.y);
  await until(async()=>(await saved()).some(item=>item.kind==='chartImage'&&item.attachment?.startsWith('data:image/')),'saved image attachment');
  console.log('PASS ghost projection, publication link and imported PNG save through the chart');

  const label = 'Инструменты рисования';
  await evaluate(`window.market.saveDrawing('demo:BTCUSDT',{id:'language-user-text',kind:'note',anchors:[{timestamp:Date.UTC(2026,0,1),value:90000}],text:${JSON.stringify(label)}})`);
  const drawingCount = (await saved()).length;
  const selectedTab = () => evaluate("document.querySelector('#chart-tabs [aria-selected=true]').getAttribute('data-instrument')");
  const tab = await selectedTab();
  async function switchTo(value) {
    const language = await middle('#language-button');
    await point(language.x,language.y);
    assert.equal(await evaluate("document.getElementById('language-settings').open"),true);
    await evaluate(`(() => {
      const dialog=document.getElementById('language-settings');
      dialog.querySelector('select').value=${JSON.stringify(value)};
      dialog.querySelector('form').requestSubmit();
    })()`);
    try {
      await until(()=>evaluate(`document.documentElement?.lang===${JSON.stringify(value)} && !!document.querySelector('#tool-groups')`),'selected language');
    } catch (error) {
      console.log(await evaluate(`JSON.stringify({lang:document.documentElement.lang,stored:localStorage.getItem('market-lens-language'),
        dialog:document.getElementById('language-settings').open,status:document.querySelector('#language-settings p').textContent})`));
      throw error;
    }
    await waitForChart();
  }
  await switchTo('ru');
  assert.equal(await evaluate("document.getElementById('tools-menu-button').getAttribute('aria-label')"),label);
  assert.equal(await selectedTab(),tab);
  assert.equal(await current('fib'),'fibSpiral');
  assert.equal(await current('lines'),'regressionTrend');
  assert.equal((await saved()).length,drawingCount);
  await shutDown(); await launch(); await waitForChart();
  assert.equal(await evaluate('document.documentElement.lang'),'ru');
  await switchTo('en');
  assert.equal((await saved()).find(item=>item.id==='language-user-text').text,label);
  assert.equal(await evaluate("document.getElementById('tools-menu-button').getAttribute('aria-label')"),'Drawing tools');
  console.log('PASS English default, Russian switch and restart, chart data and user text preserved');
}

try {
  await launch();
  if(testingToolsLanguage) await exerciseDrawingGroupsAndLanguage();
  else if(process.env.ANALOGUE_SMOKE_TOUCH_TOOLS) await exerciseTouchTools();
  else if(process.env.ANALOGUE_SMOKE_SNAPSHOT) await exerciseSnapshot();
  else if(process.env.ANALOGUE_SMOKE_CAMERA) await checkSnapshotMenu();
  else if(process.env.ANALOGUE_SMOKE_MAPPER) await exerciseMapper();
  else if(process.env.ANALOGUE_SMOKE_RSI) await exerciseRsi();
  else if(process.env.ANALOGUE_SMOKE_PANES) await exercisePaneControls();
  else if(process.env.ANALOGUE_SMOKE_FAVORITES) await exerciseFavorites();
  else if(process.env.ANALOGUE_SMOKE_MENUS) await exerciseMenus();
  else if(process.env.ANALOGUE_SMOKE_SETTINGS) await exerciseSettings();
  else if(process.env.ANALOGUE_SMOKE_TREE_DRAG) {
    const {exerciseTreeDrag}=await import('./qa-tree-drag.mjs');
    await exerciseTreeDrag({evaluate,send,mouse,middle,until,sendKey,waitForChart,launch,shutDown,client:socket});
  }
  else if(process.env.ANALOGUE_SMOKE_ALERT_ZOOM)await exerciseAlertZoom();
  else if(process.env.ANALOGUE_SMOKE_ALERT_DRAWINGS)await exerciseDrawingAlerts();
  else if(process.env.ANALOGUE_SMOKE_INDICATOR_UI)await exerciseIndicatorUI();
  else if(process.env.ANALOGUE_SMOKE_STRUCTURE)await exerciseStructureStudy();
  else if(process.env.ANALOGUE_SMOKE_STUDIES==='1') await exerciseStudies();
  else if (process.env.ANALOGUE_SMOKE_SPLIT === '1') await exerciseSplit();
  else if (process.env.ANALOGUE_SMOKE_VIEW_HISTORY === '1') await exerciseViewHistory();
  else if (process.env.ANALOGUE_SMOKE_INTERVAL_PICKER === '1') await exercisePicker();
  else if (process.env.ANALOGUE_SMOKE_PRICE_RANGE === '1') await exerciseLastPriceRange();
  else if (process.env.ANALOGUE_SMOKE_MARKETS === '1') await exerciseMarkets();
  else if (process.env.ANALOGUE_SMOKE_LONG_TEXT === '1') await exerciseLongDrawingText();
  else if (process.env.ANALOGUE_SMOKE_CURVE === '1') await exerciseCurveCompletion();
  else if (process.env.ANALOGUE_SMOKE_MARKER === '1') await exerciseMarker();
  else if (process.env.ANALOGUE_SMOKE_TAB_VIEWPORTS === '1') await exerciseTabViewports();
  else if (testingIntervals) await exerciseIntervalViewport();
  else {
  // Keep the offline workflow deterministic with explicit demo listings in this private profile.
  await waitForChart();
  await evaluate(`(() => {
    const sections = [...document.querySelectorAll('#watchlist details')].map(group => ({
      id: group.dataset.section, name: group.querySelector('summary').textContent,
      symbols: [...group.querySelectorAll('.asset')].map(row => 'demo:' + row.dataset.symbol)
    }));
    localStorage.setItem('watchlist-membership', JSON.stringify({sections, visible: sections.flatMap(group => group.symbols)}));
    return true;
  })()`);
  await shutDown();
  await launch();
  console.log('Connected to the Electron window.');
  await waitForChart();
  console.log('Demo candles rendered.');
  const firstPage = await evaluate("window.market.bars({instrument: 'demo:BTCUSDT', interval: '5m'})");
  assert.equal(firstPage.bars.length, 1200);
  const previousPage = await evaluate(`window.market.bars({instrument: 'demo:BTCUSDT', interval: '5m', before: ${firstPage.bars[0].timestamp}})`);
  assert.equal(previousPage.bars.at(-1).timestamp + 300000, firstPage.bars[0].timestamp);
  assert.equal(await evaluate("document.querySelectorAll('#watchlist .asset').length"), 5);
  assert.equal(await evaluate("document.querySelectorAll('#intervals button').length"), 8);
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.sidebar-tabs button')).map(button => button.getAttribute('aria-label'))"), ['Список котировок', 'Оповещения', 'Дерево объектов', 'Редактор индикаторов']);
  assert.equal(await evaluate(`(() => {
    const chart = document.querySelector('.main').getBoundingClientRect();
    const panel = document.querySelector('#workspace-sidebar').getBoundingClientRect();
    const rail = document.querySelector('.sidebar-tabs').getBoundingClientRect();
    return chart.right < panel.left && rail.left > panel.left && Math.abs(rail.right - panel.right) < 2;
  })()`), true);
  assert.equal(await evaluate("document.querySelectorAll('#favorites [data-tool]').length >= 12"), true);
  assert.equal(await evaluate("!!document.querySelector('#favorites-move')"), true, 'The favorites rack has a drag grip');
  assert.ok(await evaluate(`(() => {
    const chart = document.querySelector('#chart').getBoundingClientRect();
    const axis = document.querySelector('[data-price-scale=right]').getBoundingClientRect();
    return axis.width > 0 && Math.abs(axis.right - chart.right) < 2;
  })()`));
  await watchPriceScaleLabels();
  const originalSidebarWidth = await sidebarWidth();
  await evaluate(`window.dividerTrace = [];
    for (const type of ['pointerdown', 'pointermove', 'gotpointercapture', 'lostpointercapture', 'pointerup']) {
      document.addEventListener(type, event => window.dividerTrace.push([type, event.clientX,
        event.target.id, document.querySelector('#sidebar-divider').getAttribute('aria-valuenow')]), true);
    }`);
  await dragSidebar(-72);
  assert.equal(await sidebarWidth(), originalSidebarWidth + 72, JSON.stringify(await evaluate(`({
    width: innerWidth, max: document.querySelector('#sidebar-divider').getAttribute('aria-valuemax'), trace: window.dividerTrace
  })`)));
  await dragSidebar(30);
  const savedSidebarWidth = originalSidebarWidth + 42;
  await until(async () => (await sidebarWidth()) === savedSidebarWidth, 'narrowing the right panel');
  assert.equal(await evaluate("Number(localStorage.getItem('sidebar-width'))"), savedSidebarWidth);
  const baseSlope = await until(priceSlope, 'initial price scale labels');
  const zoomOut = await wheelPriceScale(120);
  assert.ok(zoomOut > baseSlope * 1.08, `Wheel toward the user should compress the chart: ${baseSlope} -> ${zoomOut}`);
  const zoomIn = await wheelPriceScale(-120);
  assert.ok(zoomIn < zoomOut * 0.93, `Wheel toward the screen should expand the chart: ${zoomOut} -> ${zoomIn}`);
  const compressed = await wheelPriceScale(120);
  const axis = await middle('[data-price-scale=right]');
  await evaluate('window.priceScaleLabels.clear()');
  await mouse('mousePressed', axis.x, axis.y, true, 1);
  await mouse('mouseReleased', axis.x, axis.y, false, 1);
  await mouse('mousePressed', axis.x, axis.y, true, 2);
  await mouse('mouseReleased', axis.x, axis.y, false, 2);
  const reset = await until(priceSlope, 'redrawing the price scale after double-click');
  assert.ok(Math.abs(reset - baseSlope) < baseSlope * 0.03, `Price reset should restore the auto range: ${baseSlope} -> ${reset}`);
  assert.ok(reset < compressed);
  console.log(`Price scale units per pixel: ${baseSlope.toFixed(2)} -> ${zoomOut.toFixed(2)} toward user -> ${zoomIn.toFixed(2)} toward screen. Double-click reset verified.`);
  const grip = await middle('#favorites-move');
  const plot = await evaluate(`(() => {
    const box = document.querySelector('.chart-content').getBoundingClientRect();
    return { x: Math.round(box.left + 50), y: Math.round(box.top + box.height * 0.72) };
  })()`);
  await mouse('mouseMoved', grip.x, grip.y);
  await mouse('mousePressed', grip.x, grip.y, true);
  await mouse('mouseMoved', plot.x, Math.round((grip.y + plot.y) / 2), true);
  await mouse('mouseMoved', plot.x, plot.y, true);
  await mouse('mouseReleased', plot.x, plot.y);
  await until(async () => evaluate("document.querySelector('body > #favorites-rack')?.dataset.floating === 'true'"), 'floating the favorites rack by dragging');
  const favoritePlacement = await evaluate("JSON.parse(localStorage.getItem('favorite-toolbar-placement'))");
  assert.ok(favoritePlacement.position);
  await evaluate("document.querySelector('#favorites-toggle').click()");
  assert.equal(await evaluate("document.querySelector('#favorites-rack').hidden"), true);
  await evaluate("document.querySelector('#favorites-toggle').click()");
  assert.equal(await evaluate("document.querySelector('#favorites-rack').hidden"), false);
  await evaluate(`document.querySelector('[data-watch-sort=symbol]').click();
    document.querySelector('[data-watch-sort=symbol]').click();`);
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#watchlist details:first-child .asset')).map(row => row.dataset.symbol)"), ['SOLUSDT', 'ETHUSDT', 'BTCUSDT']);
  await evaluate("document.querySelector('[data-watch-sort=symbol]').click()");
  await sendKey('ArrowDown', {}, '#watchlist [data-symbol=BTCUSDT]');
  await waitForChart();
  assert.equal(await evaluate("document.querySelector('#instrument-title').textContent"), 'ETHUSDT');
  await sendKey(' ', { shiftKey: true }, '#watchlist [data-symbol=ETHUSDT]');
  await waitForChart();
  assert.equal(await evaluate("document.querySelector('#instrument-title').textContent"), 'BTCUSDT');
  for (const symbol of ['SOLUSDT', 'SPYUSDT', 'CLUSDT', 'BTCUSDT']) {
    await evaluate(`document.querySelector('#watchlist [data-symbol=${symbol}]').click()`);
    await waitForChart();
    assert.equal(await evaluate("document.querySelector('#instrument-title').textContent"), symbol);
  }
  await evaluate("document.querySelector('#symbol-picker-button').click()");
  await chooseFromPicker('Ethereum');
  assert.equal(await evaluate("document.querySelector('#instrument-title').textContent"), 'ETHUSDT');
  await evaluate("document.querySelector('#symbol-picker-button').click()");
  await chooseFromPicker('BTCUSDT');
  await typeInterval('15');
  assert.equal(await evaluate("document.querySelector('#intervals [aria-pressed=true]').textContent"), '15м');
  await sendKey(',');
  assert.equal(await evaluate("document.querySelectorAll('#interval-picker .tf-cell').length"), 18);
  await evaluate("document.querySelector('#interval-picker').close()");
  for (const interval of ['1h', '4h', '1d', '1w', '5m']) await clickFrame(interval);
  await evaluate("document.querySelector('#average').click()");
  assert.equal(await evaluate("document.querySelector('#average').getAttribute('aria-pressed')"), 'true');
  console.log('All five symbols, six timeframes, watchlist sorting, and quick pickers verified.');
  await evaluate(`document.querySelector('#tools-menu-button').click();
    document.querySelector('[data-favorite=note]').click(); document.querySelector('#tools-menu-button').click();`);
  assert.equal(await evaluate("!!document.querySelector('#favorites [data-tool=note]')"), true);
  const bounds = await evaluate(`(() => {
    const rect = document.querySelector('#chart').getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  })()`);
  const x1 = Math.round(bounds.x + bounds.width * 0.46);
  const x2 = Math.round(bounds.x + bounds.width * 0.66);
  const y1 = Math.round(bounds.y + bounds.height * 0.23);
  const y2 = Math.round(bounds.y + bounds.height * 0.42);
  await clickTool('zone');
  await point(x1, y1);
  await point(x2, y2);
  const original = (await until(async () => (await saved()).at(0), 'the saved rectangle'));
  console.log('Rectangle created.');
  assert.equal(original.kind, 'zone');
  assert.equal(original.anchors.length, 2);
  await sendKey('h', { code: 'KeyH', altKey: true, ctrlKey: true });
  assert.equal(await evaluate("document.querySelector('#drawing-visibility').getAttribute('aria-pressed')"), 'true');
  assert.deepEqual((await saved())[0], original);
  await evaluate("document.querySelector('#drawing-visibility').click()");
  assert.equal(await evaluate("document.querySelector('#drawing-visibility').getAttribute('aria-pressed')"), 'false');
  await point(Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2));

  await mouse('mouseMoved', x2, y2);
  await mouse('mousePressed', x2, y2, true);
  await mouse('mouseMoved', x2 + 35, y2 + 28, true);
  await mouse('mouseReleased', x2 + 35, y2 + 28);
  const resized = await until(async () => {
    const current = (await saved()).at(0);
    return current && JSON.stringify(current.anchors) !== JSON.stringify(original.anchors) ? current : undefined;
  }, 'rectangle resize');
  await delay(550);
  await point(Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2));
  assert.equal((await saved()).length, 1);
  assert.equal(await evaluate("!document.querySelector('#object-toolbar').hidden"), true);
  await evaluate("document.querySelector('#objects-tab').click()");
  assert.equal(await evaluate("document.querySelectorAll('#object-tree .object-row').length"), 1);
  await evaluate("document.querySelector('#edit-object').click()");
  assert.equal(await evaluate("document.querySelector('#object-dialog').open"), true);
  await evaluate(`document.querySelector('#object-name').value = 'Support zone';
    document.querySelector('#object-note').value = 'Retest area';
    document.querySelector('#object-opacity').value = '38';
    document.querySelector('#object-form .dialog-save').click();`);
  const edited = await until(async () => (await saved()).find(drawing => drawing.name === 'Support zone'), 'saved drawing properties');
  assert.deepEqual(edited.anchors, resized.anchors);
  assert.equal(edited.style.fillOpacity, 38);
  assert.equal(edited.text, 'Retest area');
  await evaluate(`document.querySelector('#object-lock').click();`);
  await until(async () => (await saved())[0]?.locked, 'drawing lock');
  await evaluate(`document.querySelector('#object-hide').click();`);
  await until(async () => (await saved())[0]?.hidden, 'drawing visibility off');
  await evaluate(`document.querySelector('#object-hide').click(); document.querySelector('#object-lock').click();`);
  await until(async () => {
    const drawing = (await saved())[0];
    return drawing && !drawing.hidden && !drawing.locked;
  }, 'drawing visibility and lock restored');
  const intended = (await saved())[0];
  assert.equal(await evaluate("document.querySelector('#object-tree .object-select').textContent.includes('Support zone')"), true);
  await evaluate(`document.querySelector('#appearance').click();
    document.querySelector('#appearance-timezone').value = 'Europe/Moscow';
    document.querySelector('#appearance-gridVertical').checked = false;
    document.querySelector('#appearance-tab-1').click();`);
  assert.equal(await evaluate("document.querySelector('#appearance-panel-1').textContent.includes('Тёмный график')"), false);
  await evaluate(`document.querySelector('#appearance-background').value = '#14181f';
    document.querySelector('#appearance-wickDown').value = '#f49798';
    document.querySelector('.appearance-apply').click();`);
  assert.equal(await evaluate("document.querySelector('#timezone').title"), 'Europe/Moscow');
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('chart-appearance')).gridVertical"), false);
  await clickFrame('15m');
  assert.deepEqual((await saved()).at(0), intended);
  await clickFrame('5m');
  await shutDown();

  await launch();
  await waitForChart();
  assert.equal(await sidebarWidth(), savedSidebarWidth);
  assert.deepEqual((await saved()).at(0), intended);
  assert.equal(await evaluate("document.querySelector('#objects-tab').getAttribute('aria-selected')"), 'true');
  assert.equal(await evaluate("document.querySelector('#timezone').title"), 'Europe/Moscow');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.chart-content')).backgroundColor"), 'rgb(20, 24, 31)');
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('chart-appearance')).wickDown"), '#f49798');
  console.log('Dark chart preset removed. Custom chart colors and timezone restored after restart.');
  assert.equal(await evaluate("!!document.querySelector('#favorites [data-tool=note]')"), true);
  assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('favorite-toolbar-placement'))"), favoritePlacement);
  assert.equal(await evaluate("document.querySelector('#favorites-rack').dataset.floating"), 'true');
  assert.equal(await evaluate("document.querySelector('#average').getAttribute('aria-pressed')"), 'true');
  await evaluate("document.querySelector('#average').click()");
  assert.equal(await evaluate("document.querySelector('#average').getAttribute('aria-pressed')"), 'false');
  await point(Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2));
  await until(async () => evaluate("!document.querySelector('#object-toolbar').hidden"), 'the restored rectangle selection');
  const warmMs = await evaluate("Math.round(performance.getEntriesByName('analogue-candles-ready')[0].startTime)");
  const renderMs = await evaluate("Math.round(performance.getEntriesByName('analogue-candles-ready')[0].startTime - performance.getEntriesByName('analogue-renderer-start')[0].startTime)");
  await evaluate("document.querySelector('#delete-drawing').click()");
  await until(async () => (await saved()).length === 0, 'drawing deletion');

  const hoverDate = async (x, y) => {
    await mouse('mouseMoved', x, y + 1);
    await mouse('mouseMoved', x, y);
    return evaluate("document.querySelector('#ohlc strong').textContent");
  };
  const startDate = await hoverDate(x1, y1);
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: x2, y: y2, deltaX: 0, deltaY: -240 });
  await until(async () => (await hoverDate(x1, y1)) !== startDate, 'wheel zoom');
  const zoomedDate = await hoverDate(x1, y1);
  await mouse('mousePressed', x1, y1, true);
  await mouse('mouseMoved', x1 + 35, y1, true);
  await mouse('mouseMoved', x1 + 150, y1, true);
  await mouse('mouseReleased', x1 + 150, y1);
  await until(async () => (await hoverDate(x1, y1)) !== zoomedDate, 'drag to pan');
  // Zoom preserves the center candle. Probe away from the pivot so rounding to
  // a candle cannot hide a real change in bar spacing on a narrower plot.
  const zoomProbeX = Math.round(bounds.x + bounds.width * 0.2);
  const pannedDate = await hoverDate(zoomProbeX, y1);
  await evaluate("document.querySelector('[data-chart-action=zoom-in]').click()");
  await until(async () => (await hoverDate(zoomProbeX, y1)) !== pannedDate, 'chart navigation zoom');
  await sendKey('r', { altKey: true });
  await until(async () => (await hoverDate(x1, y1)) === startDate, 'resetting chart time and price with Alt+R');
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: x2, y: y2, deltaX: 0, deltaY: -160, modifiers: 8 });
  await until(async () => (await hoverDate(x1, y1)) !== startDate, 'panning with Shift+wheel');
  await sendKey('r', { altKey: true });
  await until(async () => (await hoverDate(x1, y1)) === startDate, 'reset after Shift+wheel');

  await evaluate(`const snap = document.querySelector('#drawing-snap'); snap.value = 'strong';
    snap.dispatchEvent(new Event('change', { bubbles: true }));`);
  await clickTool('level');
  await point(x2, y2);
  const level = await until(async () => (await saved()).find(drawing => drawing.kind === 'level'), 'snapping a drawing to candle prices');
  const candle = firstPage.bars.find(bar => bar.timestamp === level.anchors[0].timestamp);
  assert.ok(candle && ['open', 'high', 'low', 'close'].some(field => candle[field] === level.anchors[0].value),
    'The level snaps to one of the candle’s OHLC values');
  await evaluate("document.querySelector('#delete-drawing').click()");
  await until(async () => (await saved()).length === 0, 'removing the snapped drawing');
  await evaluate(`const snapOff = document.querySelector('#drawing-snap'); snapOff.value = 'off';
    snapOff.dispatchEvent(new Event('change', { bubbles: true }));`);
  console.log('Favorite rack drag, visibility, saved position, drawing visibility, OHLC snapping, and Shift+wheel verified.');

  await clickTool('note');
  await point(x2, y2);
  await until(async () => evaluate("document.activeElement.id === 'note-input'"), 'the inline text editor');
  await evaluate("document.querySelector('#note-input').value = 'Research note'");
  await sendKey('Enter', { ctrlKey:true }, '#note-input');
  await until(async () => (await saved()).some(drawing => drawing.kind === 'note' && drawing.text === 'Research note'), 'the saved note');
  await evaluate(`document.querySelector('#appearance').click();
    document.querySelector('#appearance-background').value = '#283138';
    document.querySelector('#appearance-navigation').value = 'hide';
    document.querySelector('.appearance-apply').click();`);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.chart-content')).backgroundColor"), 'rgb(40, 49, 56)');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#chart-navigation')).display"), 'none');
  await evaluate(`document.querySelector('#appearance').click();
    document.querySelector('#appearance-background').value = '#ffffff';
    document.querySelector('.appearance-cancel').click();`);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.chart-content')).backgroundColor"), 'rgb(40, 49, 56)');
  await evaluate(`document.querySelector('#appearance').click();
    document.querySelector('.appearance-reset').click(); document.querySelector('.appearance-apply').click();`);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#chart-navigation')).display"), 'flex');

  await evaluate("document.querySelector('#import').click()");
  await until(async () => evaluate("document.querySelector('#status').textContent.includes('Данные CSV') && document.querySelector('#quote').textContent === '107,00'"), 'charting a real imported CSV');
  const imported = await evaluate("window.market.bars({instrument: 'import:BTCUSDT', interval: '5m'})");
  assert.equal(imported.bars.length, 3);
  assert.equal(imported.bars.at(-1).close, 107);
  await evaluate("document.querySelector('#import').click()");
  await until(async () => evaluate("!document.querySelector('#import').disabled"), 'reimporting the same CSV');
  const rolledUp = await evaluate("window.market.bars({instrument: 'import:BTCUSDT', interval: '15m'})");
  assert.equal(rolledUp.bars.length, 1);
  assert.equal(rolledUp.bars[0].volume, 100);
  assert.equal((await evaluate("window.market.bars({instrument: 'import:BTCUSDT', interval: '5m'})")).bars.length, 3);
  console.log('CSV import, repeat import, and aggregation verified through renderer and worker.');
  console.log(`Electron smoke passed. Chart paging, pan, zoom, drawing clicks and edits, Object Tree, favorites and appearance persistence. Warm renderer load ${warmMs} ms, including ${renderMs} ms from renderer script start.`);

  if (process.env.ANALOGUE_SMOKE_ONLINE === '1') {
    await evaluate("localStorage.removeItem('watchlist-membership'); true");
    await shutDown();
    await launch();
    for (const symbol of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'SPYUSDT', 'CLUSDT']) {
      const result = await evaluate(`window.market.bars({instrument: 'binance:${symbol}', interval: '5m'})`);
      assert.ok(result.bars.length > 0, result.error);
      assert.equal(result.error, undefined);
    }
    await evaluate("document.querySelector('#symbol-picker-button').click(); document.querySelector('#picker-options [data-instrument=\"binance:BTCUSDT\"]').click()");
    await until(async () => evaluate("document.querySelector('#status').textContent.includes('Binance Futures · обновлено')"), 'the Binance Futures chart');
    await evaluate("document.querySelector('#watchlist-tab').click()");
    await until(async () => evaluate("Array.from(document.querySelectorAll('.asset-price')).every(cell => cell.textContent !== '—')"), 'the five futures quotes');
    await evaluate(`Array.from(document.querySelectorAll('#intervals button')).find(button => button.dataset.interval === '1w').click();`);
    await until(async () => evaluate("document.querySelector('#status').textContent.includes('Binance Futures · обновлено')"), 'the weekly futures chart');
    await evaluate("document.querySelector('#backfill').click()");
    await until(async () => evaluate("document.querySelector('#backfill-progress').textContent.includes('история сохранена')"), 'completing a live weekly history download');
    console.log('Packaged app fetched Binance Futures candles and daily watchlist quotes for all five instruments.');
  }

  const snapshot = process.env.ANALOGUE_SMOKE_SCREENSHOT;
  if (snapshot) {
    try {
      const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: false });
      await writeFile(snapshot, Buffer.from(result.data, 'base64'));
    } catch (error) {
      console.log(`Screenshot unavailable from this hidden window. ${error.message}`);
    }
  }
  }
} finally {
  await shutDown();
  if (dirname(profile) === temp && basename(profile).startsWith('analogue-smoke-')) {
    await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}
