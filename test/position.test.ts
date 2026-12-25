import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { MarketStore } from '../src/data.ts';
import { drawingFigures, DRAWING_TOOLS, positionBadgeColor } from '../src/drawing-tools.ts';
import { DEFAULT_DRAWING_STYLE, type Anchor, type Drawing } from '../src/model.ts';
import {
  calculatePosition, DEFAULT_POSITION_SETTINGS, isPositionKind, normalizePositionAnchors, positionMark,
  positionSpec, type PositionSpec
} from '../src/position.ts';

const start = Date.UTC(2025, 0, 1);
const end = start + 5 * 60_000;
const spec: PositionSpec = { tickSize: 0.01, quantityStep: 0.01, multiplier: 1, currency: 'USDT' };
const fixed = { ...DEFAULT_POSITION_SETTINGS, riskMode: 'fixed' as const, riskAmount: 50 };
const levels = (entry = 100, stop = 95, target = 110): Anchor[] => [
  { timestamp: start, value: entry }, { timestamp: start, value: stop },
  { timestamp: start, value: target }, { timestamp: end, value: entry }
];

function approx(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) < 1e-9, `Expected ${expected}, received ${actual}`);
}

test('POS-01 risk sizing for the requested long fixture yields 10 units and a 2:1 ratio', () => {
  const result = calculatePosition('longPosition', levels(), fixed, spec);
  assert.deepEqual([result.quantity, result.monetaryRisk, result.grossProfit, result.rewardToRisk], [10, 50, 100, 2]);
});

test('POS-02 risk sizing for the requested short fixture yields 10 units and a 2:1 ratio', () => {
  const result = calculatePosition('shortPosition', levels(100, 105, 90), fixed, spec);
  assert.deepEqual([result.quantity, result.monetaryRisk, result.grossProfit, result.rewardToRisk], [10, 50, 100, 2]);
});

test('POS-03 account balance and percentage determine the position risk budget', () => {
  const result = calculatePosition('longPosition', levels(), { ...fixed, accountBalance: 4000, riskMode: 'percent', riskPercent: 1.25 }, spec);
  assert.equal(result.riskBudget, 50);
  assert.equal(result.quantity, 10);
});

test('POS-04 manual sizing uses its own quantity and reports actual monetary risk', () => {
  const result = calculatePosition('longPosition', levels(), { ...fixed, sizingMode: 'manual', manualQuantity: 3 }, spec);
  assert.deepEqual([result.quantity, result.monetaryRisk, result.grossProfit], [3, 15, 30]);
});

test('POS-05 round-trip fees count against both stop risk and target net profit', () => {
  const result = calculatePosition('longPosition', levels(), { ...fixed, sizingMode: 'manual', manualQuantity: 10, feePercent: 0.1 }, spec);
  approx(result.stopFees, 1.95);
  approx(result.targetFees, 2.10);
  approx(result.grossRisk, 50);
  approx(result.monetaryRisk, 51.95);
  approx(result.grossProfit, 100);
  approx(result.netProfit, 97.90);
  approx(result.rewardToRisk, 97.90 / 51.95);
});

test('POS-06 fee-inclusive sizing stays within the fixed risk budget', () => {
  const result = calculatePosition('longPosition', levels(), { ...fixed, feePercent: 0.1 }, spec);
  assert.equal(result.quantity, 9.62);
  assert.ok(result.monetaryRisk <= 50);
  assert.ok((result.quantity + spec.quantityStep) * (5 + 0.195) > 50);
});

test('POS-07 short round-trip fees use the stop and target notional independently', () => {
  const result = calculatePosition('shortPosition', levels(100, 105, 90), { ...fixed, sizingMode: 'manual', manualQuantity: 10, feePercent: 0.1 }, spec);
  approx(result.stopFees, 2.05);
  approx(result.targetFees, 1.90);
  approx(result.netProfit, 98.10);
});

test('POS-08 multiplier scales per-unit risk and profit and reduces risk-sized quantity', () => {
  const result = calculatePosition('longPosition', levels(), fixed, { ...spec, multiplier: 2 });
  assert.deepEqual([result.quantity, result.monetaryRisk, result.grossProfit], [5, 50, 100]);
});

test('POS-09 size is rounded down to increment instead of exceeding budget', () => {
  const result = calculatePosition('longPosition', levels(), { ...fixed, riskAmount: 49 }, { ...spec, quantityStep: 0.25 });
  assert.deepEqual([result.quantity, result.monetaryRisk], [9.75, 48.75]);
});

test('POS-10 quantity that equals a fractional increment is retained', () => {
  const result = calculatePosition('longPosition', levels(), { ...fixed, riskAmount: 0.15 }, { ...spec, quantityStep: 0.01 });
  assert.equal(result.quantity, 0.03);
});

test('POS-11 manual quantity respects the same increment', () => {
  const result = calculatePosition('longPosition', levels(), { ...fixed, sizingMode: 'manual', manualQuantity: 3.24 }, { ...spec, quantityStep: 0.25 });
  assert.equal(result.quantity, 3);
});

test('POS-12 position price handles snap to tick and align with entry and span', () => {
  const [entry, stop, target, span] = levels(100.04, 94.96, 110.14);
  const actual = normalizePositionAnchors('longPosition', [entry,
    { ...stop, timestamp: end }, { ...target, timestamp: end }, { ...span, value: 115 }], { ...spec, tickSize: 0.1 });
  assert.deepEqual(actual, levels(100, 95, 110.1));
});

test('POS-13 long position rejects a stop above its entry', () => {
  assert.throws(() => calculatePosition('longPosition', levels(100, 101, 110), fixed, spec), /стоп/i);
});

test('POS-14 short position rejects a target above its entry', () => {
  assert.throws(() => calculatePosition('shortPosition', levels(100, 105, 110), fixed, spec), /цель/i);
});

test('POS-15 stop that rounds to the entry creates zero risk distance and is rejected', () => {
  assert.throws(() => calculatePosition('longPosition', levels(100, 99.98, 110), fixed, { ...spec, tickSize: 0.1 }), /стоп/i);
});

test('POS-16 nonpositive and nonfinite price levels are rejected', () => {
  assert.throws(() => calculatePosition('longPosition', levels(100, 0, 110), fixed, spec), /цен/i);
  assert.throws(() => calculatePosition('longPosition', levels(Infinity, 95, 110), fixed, spec), /цен/i);
});

test('POS-17 end must be later than start', () => {
  const anchors = levels();
  anchors[3].timestamp = start;
  assert.throws(() => normalizePositionAnchors('longPosition', anchors, spec), /конец.*позже/i);
});

test('POS-18 quantity below one lot reports an actionable validation error', () => {
  assert.throws(() => calculatePosition('longPosition', levels(), { ...fixed, riskAmount: 1 }, { ...spec, quantityStep: 1 }), /шага количества/i);
});

test('POS-19 invalid balance, risk percentage and fee are rejected', () => {
  assert.throws(() => calculatePosition('longPosition', levels(), { ...fixed, accountBalance: -1 }, spec), /баланс/i);
  assert.throws(() => calculatePosition('longPosition', levels(), { ...fixed, riskPercent: 101 }, spec), /процент риска/i);
  assert.throws(() => calculatePosition('longPosition', levels(), { ...fixed, feePercent: -1 }, spec), /комиссия/i);
});

test('POS-20 a valid plan can report a negative net result under fees', () => {
  const result = calculatePosition('longPosition', levels(100, 95, 101), { ...fixed, sizingMode: 'manual', manualQuantity: 1, feePercent: 1 }, spec);
  assert.ok(result.grossProfit > 0 && result.netProfit < 0 && result.rewardToRisk < 0);
});

test('POS-21 published increments are applied per supported instrument', () => {
  assert.deepEqual(positionSpec('binance:BTCUSDT'), { tickSize: 0.1, quantityStep: 0.001, multiplier: 1, currency: 'USDT' });
  assert.deepEqual(positionSpec('binance:ETHUSDT'), { tickSize: 0.01, quantityStep: 0.001, multiplier: 1, currency: 'USDT' });
  for (const symbol of ['SOLUSDT', 'CLUSDT', 'SPYUSDT'] as const) {
    const steps = positionSpec(`binance:${symbol}`);
    assert.equal(steps.tickSize, 0.01);
    assert.equal(steps.quantityStep, 0.01);
  }
});

test('POS-22 drawing tools register separate long and short tools', () => {
  assert.deepEqual(DRAWING_TOOLS.filter(tool => isPositionKind(tool.id)).map(({ id, label, anchors }) => [id, label, anchors]), [
    ['longPosition', 'Длинная позиция', 4], ['shortPosition', 'Короткая позиция', 4]
  ]);
  assert.equal(isPositionKind('zone'), false);
});

test('POS-23 overlay uses distinct reward/risk fills, line settings, labels and font size', () => {
  const coordinates = [{ x: 25, y: 50 }, { x: 25, y: 70 }, { x: 25, y: 10 }, { x: 150, y: 50 }];
  const figures = drawingFigures('longPosition', coordinates, { width: 500, height: 200 }, '', {
    anchors: levels(), settings: fixed, spec, style: { rewardColor: '#005522', riskColor: '#aa0011', fillOpacity: 50, fontSize: 16 }
  });
  const rects = figures.filter(fig => fig.type === 'rect' && !fig.ignoreEvent);
  assert.equal(rects.length, 2);
  assert.deepEqual(rects.map(fig => (fig.styles as { color: string }).color).sort(), ['#00552280', '#aa001180']);
  const captions = figures.filter(fig => fig.type === 'text');
  assert.ok(captions.some(fig => (fig.attrs as { text: string }).text.startsWith('Цель: 10 (10%)')));
  assert.ok(captions.some(fig => (fig.attrs as { text: string }).text.includes('Кол-во: 10')));
  assert.ok(captions.every(fig => (fig.styles as { size: number }).size === 16));
});

test('default position bands use 20% opacity and labels use the reference colors', () => {
  const coordinates = [{ x: 25, y: 80 }, { x: 25, y: 110 }, { x: 25, y: 40 }, { x: 200, y: 80 }];
  const figures = drawingFigures('longPosition', coordinates, { width: 440, height: 200 }, '', {
    anchors: levels(), settings: fixed, spec
  });
  const bands = figures.filter(figure => figure.type === 'rect' && !figure.ignoreEvent);
  assert.deepEqual(bands.map(figure => (figure.styles as {color:string}).color), ['#66bb6a33','#b2283333']);
  const labels = figures.filter(figure => figure.type === 'text');
  assert.deepEqual(labels.map(figure => (figure.styles as {backgroundColor:string}).backgroundColor),
    ['#b22833','#66bb6a','transparent','transparent']);
  assert.equal(positionBadgeColor('#30b17233'),'#30b172');
  const [result, ratio] = labels.slice(-2).map(figure => figure.attrs as {x:number;y:number});
  assert.equal(result.x,ratio.x);
  assert.equal(ratio.y-result.y,13);
});

test('POS-24 position appearance can suppress labels without hiding its zones', () => {
  const figures = drawingFigures('shortPosition', [{ x: 25, y: 50 }, { x: 25, y: 15 }, { x: 25, y: 90 }, { x: 150, y: 50 }],
    { width: 200, height: 200 }, 'Example', { anchors: levels(100, 105, 90), settings: fixed, spec, style: { labels: false } });
  assert.equal(figures.filter(fig => fig.type === 'rect').length, 2);
  assert.equal(figures.filter(fig => fig.type === 'text').length, 0);
});

test('position tracking starts on the first wick touching entry inside the plan', () => {
  const anchors = levels();
  const span = end-start;
  const early = {timestamp:start-1,open:98,low:97,high:100,close:99};
  const waiting = {timestamp:start,open:101,low:100.5,high:103,close:102};
  const touch = {timestamp:start+span/2,open:101,low:100,high:104,close:102};
  const next = {timestamp:end,open:102,low:101,high:104,close:103};
  const after = {timestamp:end+span/2,open:103,low:102,high:130,close:130};
  for (const [kind, plan] of [['longPosition', anchors], ['shortPosition', levels(100,105,90)]] as const) {
    assert.equal(positionMark(kind, plan, [early,waiting]),undefined);
    assert.deepEqual(positionMark(kind, plan, [early,waiting,touch]),
      {timestamp:touch.timestamp,value:102,enteredAt:touch.timestamp,state:'open'});
    assert.deepEqual(positionMark(kind, plan, [early,waiting,touch,next,after]),
      {timestamp:end,value:103,enteredAt:touch.timestamp,state:'open'});
  }
  assert.deepEqual(anchors,levels());
});

test('long and short progress freeze at the first confirmed exit level', () => {
  const entry = {timestamp:start,open:101,low:99,high:102,close:101};
  const up = {timestamp:start+60_000,open:101,low:101,high:113,close:107};
  const down = {timestamp:end,open:107,low:88,high:108,close:90};
  assert.deepEqual(positionMark('longPosition',levels(),[entry,up,down]),
    {timestamp:up.timestamp,value:110,enteredAt:start,state:'target'});
  assert.deepEqual(positionMark('shortPosition',levels(100,105,90),[entry,up,down]),
    {timestamp:up.timestamp,value:105,enteredAt:start,state:'stop'});
  assert.deepEqual(positionMark('shortPosition',levels(100,105,90),[entry,down]),
    {timestamp:end,value:105,enteredAt:start,state:'stop'});
});

test('entry candle only counts exits provably after entry and later ambiguous candles count the stop first', () => {
  const first = {timestamp:start,open:98,low:94,high:102,close:101};
  const both = {timestamp:end,open:101,low:94,high:111,close:106};
  assert.deepEqual(positionMark('longPosition',levels(),[first]),
    {timestamp:start,value:101,enteredAt:start,state:'open'});
  assert.deepEqual(positionMark('longPosition',levels(),[{...first,high:111}]),
    {timestamp:start,value:110,enteredAt:start,state:'target'});
  assert.deepEqual(positionMark('longPosition',levels(),[first,both]),
    {timestamp:end,value:95,enteredAt:start,state:'stop'});
});

test('a gap across the entry price does not open the position', () => {
  const below = {timestamp:start,open:98,low:97,high:99,close:98};
  const above = {timestamp:end,open:102,low:101,high:104,close:103};
  assert.equal(positionMark('longPosition',levels(),[below,above]),undefined);
  assert.equal(positionMark('shortPosition',levels(100,105,90),[below,above]),undefined);
});

test('progress starts at the entry touch while the planned boxes keep their anchors', () => {
  const coords = [{x:10,y:50},{x:10,y:65},{x:10,y:30},{x:150,y:50}];
  const figures = drawingFigures('longPosition',coords,{width:200,height:130},'',{
    anchors:levels(),settings:fixed,spec,progress:{entryX:36,pixel:{x:80,y:22},value:114,state:'open'},showDetails:false
  });
  assert.deepEqual(figures.find(figure => figure.type==='rect'&&figure.ignoreEvent)?.attrs,{x:36,y:30,width:44,height:20});
  assert.deepEqual(figures.at(-1)?.attrs,{coordinates:[{x:36,y:50},{x:80,y:22}]});
  assert.equal(figures.some(figure => figure.type==='text'),false);
});

test('POS-25 both directions and per-tool appearance survive SQLite close and reopen', t => {
  const temp = resolve(tmpdir());
  const profile = mkdtempSync(join(temp, 'analogue-position-'));
  t.after(() => {
    if (dirname(profile) === temp && basename(profile).startsWith('analogue-position-')) rmSync(profile, { recursive: true, force: true });
  });
  const database = join(profile, 'positions.sqlite');
  const style = { ...DEFAULT_DRAWING_STYLE, fontSize: 16, labels: false, riskColor: '#ac3333', rewardColor: '#339766' };
  const drawings: Drawing[] = [
    { id: 'long', kind: 'longPosition', anchors: levels(), text: 'Long fixture', position: fixed, style },
    { id: 'short', kind: 'shortPosition', anchors: levels(100, 105, 90), text: 'Short fixture', position: { ...fixed, feePercent: 0.1 }, style }
  ];
  const store = new MarketStore(database);
  try {
    for (const drawing of drawings) store.saveDrawing('binance:BTCUSDT', drawing);
  } finally { store.close(); }
  const reopened = new MarketStore(database);
  try {
    assert.deepEqual(reopened.drawings('binance:BTCUSDT'), drawings);
    assert.deepEqual(reopened.drawings('demo:BTCUSDT'), []);
  } finally { reopened.close(); }
});

test('POS-26 a decimal price exactly between ticks rounds to the upper tick', () => {
  const anchors = normalizePositionAnchors('longPosition', levels(1.15, 1.05, 1.25), { ...spec, tickSize: 0.1 });
  assert.deepEqual(anchors.map(anchor => anchor.value), [1.2, 1.1, 1.3, 1.2]);
});
