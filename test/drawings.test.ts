import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawingFigures, FAVORITE_TOOLS, intersectsDrawing, zoneHandles } from '../src/drawing-tools.ts';
import { isAddedDrawing } from '../src/drawing-catalog.ts';
import { zoneStyle, zoneSettings } from '../src/drawing-settings.ts';
import { compatiblePreset } from '../src/drawing-templates.mts';
import { MarketStore } from '../src/data.ts';
import { DEFAULT_DRAWING_STYLE, type Drawing, type Instrument, type MarketApi } from '../src/model.ts';
import { DEFAULT_POSITION_SETTINGS, DEFAULT_POSITION_STYLE, positionSpec } from '../src/position.ts';
import { markerIndexAtTime, markerTimeAtIndex } from '../src/marker-coordinates.mts';
import type { Chart, Coordinate, OverlayCreate, OverlayEvent } from 'klinecharts';

// The chart library reads the user agent at module load even when only registering overlays.
Object.defineProperty(globalThis, 'window', { configurable: true, value: { navigator: globalThis.navigator } });
const { ChartDrawings } = await import('../src/drawings.mts');
const { alignLastPrice, candleCountdown } = await import('../src/last-price.mts');
const { getOverlayClass } = await import('klinecharts');
Reflect.deleteProperty(globalThis, 'window');

test('last price leaves the pane on either side and returns at its actual candle height', () => {
  let height = 200, close = 101;
  const axis = { convertToNicePixel: (_value: number) => 10, convertToPixel: (value: number) => 100 - value };
  alignLastPrice({
    getYAxes: ({paneId}: {paneId: string}) => paneId === 'candle_pane' ? [axis] : [],
    getDataList: () => [{close}], getSize: () => ({height})
  } as unknown as Chart);
  assert.ok(axis.convertToNicePixel(close) < -32);
  assert.equal(axis.convertToNicePixel(99), 10, 'indicator retains its own projection');
  close = 99;
  assert.equal(axis.convertToNicePixel(close), 1);
  height = 70;
  close = 30;
  assert.ok(axis.convertToNicePixel(close) < -32);
  height = 71;
  assert.equal(axis.convertToNicePixel(close), 70);
  close = 100;
  assert.equal(axis.convertToNicePixel(close), 0);
});

test('live price marker counts down to the candle boundary and hides outside its interval', () => {
  const start = Date.UTC(2026, 0, 1);
  const length = 900_000;
  assert.equal(candleCountdown(start, length, start + 699_000), '03:21');
  assert.equal(candleCountdown(start, length, start + length - 1), '00:01');
  assert.equal(candleCountdown(start, length, start + length), '');
  assert.equal(candleCountdown(start, length, start - 1), '');
});

const bounds = { width: 300, height: 180 };
const first = { x: 43, y: 77 };
const second = { x: 142, y: 39 };
const third = { x: 54, y: 116 };

test('horizontal ray labels keep the label ink and have no background box', () => {
  const label = drawingFigures('horizontalRay', [first], bounds, 'mBOS').find(figure=>figure.type==='text');
  assert.equal((label?.attrs as {text:string}).text,'mBOS');
  assert.equal((label?.styles as {backgroundColor:string}).backgroundColor,'transparent');
});

test('Curve has one arrowhead pointing along the last visible segment', () => {
  const tip = { x: 100, y: 30 };
  const points = [{ x: 40, y: 80 }, { x: 100, y: 80 }, tip, { ...tip }];
  const [curve, head, ...extra] = drawingFigures('path', points, bounds);
  assert.deepEqual(curve.attrs, { coordinates: points });
  assert.equal(head?.type, 'line');
  assert.equal(extra.length, 0);
  const [firstWing, arrowTip, secondWing] = (head.attrs as { coordinates: typeof points }).coordinates;
  assert.deepEqual(arrowTip, tip);
  assert.ok(Math.min(firstWing.x, secondWing.x) < tip.x && Math.max(firstWing.x, secondWing.x) > tip.x);
  assert.ok(firstWing.y > tip.y && secondWing.y > tip.y);
  assert.equal(drawingFigures('path', [tip, { ...tip }], bounds).length, 1);
});

test('Marker preserves sub-candle positions before, between and after irregularly spaced candles', () => {
  const bars = [{ timestamp: 1000 }, { timestamp: 2000 }, { timestamp: 6000 }];
  const samples = [[500, -.5], [1250, .25], [3000, 1.25], [9000, 2.75]];
  for (const [timestamp, index] of samples) {
    assert.equal(markerIndexAtTime(bars, timestamp, 1000), index);
    assert.equal(markerTimeAtIndex(bars, index, 1000), timestamp);
  }
  assert.equal(markerIndexAtTime(bars.slice(0, 1), 1250, 1000), .25);
  assert.equal(markerTimeAtIndex(bars.slice(0, 1), .25, 1000), 1250);
});

test('selected Long and Short Position badges survive a rectangle label crossing the entry', t => {
  const document = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ ownerDocument: {}, getContext: () => ({
      scale() {}, measureText: (text: string) => ({ width: text.length * 6 })
    }) })
  } });
  t.after(() => document ? Object.defineProperty(globalThis, 'document', document) : Reflect.deleteProperty(globalThis, 'document'));

  for (const kind of ['longPosition', 'shortPosition'] as const) {
    const chart = { getDataList: () => [] } as unknown as Chart;
    const zoneClass = getOverlayClass('analogue-zone')!;
    const positionClass = getOverlayClass(`analogue-${kind}`)!;
    const zone = new zoneClass();
    zone.id = 'rectangle';
    zone.extendData = { text:'FVG 4H', style:zoneStyle, selected:false, hovered:false };
    const position = new positionClass();
    position.id = kind;
    const direction = kind === 'longPosition' ? 1 : -1;
    position.points = [100, 100 - 5 * direction, 100 + 10 * direction, 100]
      .map((value, index) => ({ timestamp:index === 3 ? 2 : 1, value }));
    const options = { text:'', style:DEFAULT_POSITION_STYLE, selected:true, hovered:false,
      position:{ settings:DEFAULT_POSITION_SETTINGS, spec:positionSpec('demo:BTCUSDT') } };
    position.extendData = options;
    const render = (overlay: typeof zone, coordinates: Coordinate[]) => [overlay.createPointFigures!({
      chart, overlay, coordinates, bounding:{ left:0, top:0, right:0, bottom:0, ...bounds }, xAxis:null, yAxis:null
    })].flat();
    const zonePoints = [{ x:90, y:55 }, { x:230, y:103 }];
    const positionPoints = [{ x:90, y:60 }, { x:90, y:60 + 32 * direction },
      { x:90, y:60 - 32 * direction }, { x:230, y:60 }];
    const labels = (figures: ReturnType<typeof render>) => figures.filter(figure => figure.type === 'text')
      .map(figure => (figure.attrs as { text:string }).text);
    assert.deepEqual(labels(render(zone, zonePoints)), ['FVG 4H']);
    const selected = labels(render(position, positionPoints));
    assert.ok(selected.some(text => text.includes('Qty: 20')));
    assert.ok(selected.includes('Risk/reward ratio: 2'));
    assert.ok(selected.some(text => text.startsWith('Stop:')));
    assert.ok(selected.some(text => text.startsWith('Target:')));
    for (const endX of [130, 260]) {
      render(zone, zonePoints);
      assert.deepEqual(labels(render(position, [...positionPoints.slice(0, 3), { x:endX, y:60 }])), selected);
    }
    position.extendData = { ...options, selected:false };
    assert.deepEqual(labels(render(position, positionPoints)), []);
    position.extendData = { ...options, selected:false, hovered:true };
    assert.deepEqual(labels(render(position, positionPoints)), selected);
    position.extendData = { ...options, style:{ ...DEFAULT_POSITION_STYLE, labels:false } };
    assert.deepEqual(labels(render(position, positionPoints)), []);
  }
});

test('marquee selects visible extensions and excludes empty space inside a line bounding box', () => {
  const points = [{ x:40,y:40 },{ x:80,y:80 }];
  const extended = drawingFigures('trend',points,bounds,'',undefined,{...DEFAULT_DRAWING_STYLE,extent:'right'});
  assert.equal(intersectsDrawing(extended,{left:100,right:125,top:100,bottom:125}),true);
  assert.equal(intersectsDrawing(extended,{left:100,right:125,top:52,bottom:65}),false);
  const region = drawingFigures('zone',points,bounds,'',undefined,{...zoneStyle,extent:'right'});
  assert.equal(intersectsDrawing(region,{left:100,right:125,top:52,bottom:65}),true);
});

test('favorite drawing tools produce their geometry and distinguish a ray from a full level', () => {
  for (const kind of FAVORITE_TOOLS) {
    if (isAddedDrawing(kind)) continue;
    assert.ok(drawingFigures(kind, [first, second, third], bounds).length, kind);
  }
  const line = (kind: 'level' | 'horizontalRay') => drawingFigures(kind, [first], bounds)[0].attrs;
  assert.deepEqual(line('level'), { coordinates: [{ x: 0, y: 77 }, { x: 300, y: 77 }] });
  assert.deepEqual(line('horizontalRay'), { coordinates: [{ x: 43, y: 77 }, { x: 300, y: 77 }] });
});

test('a parallel channel and a rectangle each provide a fillable region', () => {
  assert.ok(drawingFigures('parallelChannel', [first, second, third], bounds).some(figure => figure.type === 'polygon'));
  assert.deepEqual(drawingFigures('zone', [first, second], bounds)[0].attrs, { x: 43, y: 39, width: 99, height: 38 });
});

test('retains drawing attributes and old drawings through the same storage format', () => {
  const store = new MarketStore(':memory:');
  try {
    const legacy: Drawing = { id: 'old', kind: 'level', text: '', anchors: [{ timestamp: 1, value: 9 }] };
    const enhanced: Drawing = { ...legacy, id: 'new', name: 'Market open', hidden: true, locked: true,
      style: { ...DEFAULT_DRAWING_STYLE, width: 4, dash: 'dashed' } };
    store.saveDrawing('demo:BTCUSDT', legacy);
    store.saveDrawing('demo:BTCUSDT', enhanced);
    assert.deepEqual(store.drawings('demo:BTCUSDT'), [enhanced, legacy]);
  } finally {
    store.close();
  }
});

test('extended zone keeps resize anchors and text centered between its original anchors', () => {
  const figures = drawingFigures('zone',[second,first],bounds,'OB',undefined,{...zoneStyle,zone:{...zoneSettings,middle:true},extent:'both'});
  assert.deepEqual(figures[0].attrs,{x:0,y:39,width:300,height:38});
  assert.deepEqual(figures.map(f=>f.type),['rect','line','line','text']);
  assert.deepEqual(figures[3].attrs,{text:'OB',x:92.5,y:58,align:'center',baseline:'middle'});
  assert.equal(new Set(zoneHandles(second,first).map(f=>JSON.stringify(f.attrs))).size,8);
});

test('zone text moves with its anchors when the viewport clips one edge', () => {
  const style = { ...zoneStyle, extent:'right' as const };
  const figures = drawingFigures('zone',[{x:-50,y:35},{x:210,y:80}],bounds,'OB',undefined,style);
  assert.equal((figures.find(figure => figure.type==='text')?.attrs as {x:number}).x,80);
});

test('zone text disappears when the font no longer fits and the middle line closes the gap', () => {
  const style = {...zoneStyle,zone:{...zoneSettings,middle:true},fontSize:28};
  const normal = drawingFigures('zone',[{x:10,y:35},{x:260,y:69}],bounds,'FVG 1D',undefined,style);
  assert.deepEqual(normal.map(figure => figure.type),['rect','line','line','text']);
  const short = drawingFigures('zone',[{x:10,y:35},{x:260,y:58}],bounds,'FVG 1D',undefined,style);
  assert.deepEqual(short.map(figure => figure.type),['rect','line']);
  const narrow = drawingFigures('zone',[{x:10,y:35},{x:35,y:69}],bounds,'FVG 1D',undefined,style);
  assert.deepEqual(narrow.map(figure => figure.type),['rect','line']);
});

test('outline-only zone supports outside right-aligned multiline text and independent font weight', () => {
  const zone = {...zoneSettings, background:false,middle:false,italic:true,bold:true,align:'right',placement:'below'} as const;
  const figures = drawingFigures('zone',[first,second],bounds,'one\ntwo',undefined,{...zoneStyle,zone});
  assert.deepEqual(figures.map(f=>f.type),['rect','text','text']);
  assert.deepEqual(figures[0].styles,{style:'stroke'});
  const firstRow=figures[1].attrs as {y:number;align:string};
  assert.ok(firstRow.y>77);assert.equal(firstRow.align,'right');
  assert.equal((figures[1].styles as {weight:string}).weight,'italic bold');
});

test('zone templates round-trip zone options and transfer common ink to a horizontal line', () => {
  assert.deepEqual(compatiblePreset('zone','zone',{style:zoneStyle},{}).style?.zone,zoneSettings);
  const line=compatiblePreset('zone','level',{style:zoneStyle},{}).style;
  assert.equal(line?.zone,undefined);assert.equal(line?.stroke,zoneStyle.stroke);
});

test('armed horizontal lines trigger only on crossing by their own instrument', async () => {
  const item:Drawing={id:'line-alert',kind:'level',text:'',anchors:[{timestamp:1,value:100}],crossingAlert:true};
  const {controller,store,reference}=drawingHarness(item);
  try {
    await controller.show(reference);
    assert.deepEqual(controller.crossedLevels(reference,99,100),[item]);
    assert.deepEqual(controller.crossedLevels(reference,101,99),[item]);
    assert.deepEqual(controller.crossedLevels(reference,100,100),[]);
    assert.deepEqual(controller.crossedLevels('demo:ETHUSDT',99,101),[]);
    assert.deepEqual(controller.crossedLevels(reference,undefined,101),[]);
  } finally {store.close();}
});

test('a rectangle alert fires at either boundary and stays quiet within the zone', async () => {
  const item: Drawing = { id:'zone-alert',kind:'zone',text:'',
    anchors:[{timestamp:1,value:105},{timestamp:2,value:95}],crossingAlert:true };
  const {controller,store,reference} = drawingHarness(item);
  try {
    await controller.show(reference);
    assert.deepEqual(controller.crossedLevels(reference,94,96),[item]);
    assert.deepEqual(controller.crossedLevels(reference,106,104),[item]);
    assert.deepEqual(controller.crossedLevels(reference,94,106),[item]);
    assert.deepEqual(controller.crossedLevels(reference,96,104),[]);
  } finally {store.close();}
});

function drawingHarness(initial: Drawing, options?: ConstructorParameters<typeof ChartDrawings>[8]) {
  const reference = 'demo:BTCUSDT' as const;
  const store = new MarketStore(':memory:');
  store.saveDrawing(reference, initial);
  const overlays = new Map<string, OverlayCreate>();
  const chart = {
    createOverlay: (overlay: OverlayCreate) => {
      if (!overlay.id) return null;
      overlays.set(overlay.id, overlay);
      return overlay.id;
    },
    overrideOverlay: (patch: Partial<OverlayCreate>) => {
      for (const [id, overlay] of overlays) {
        if (patch.id && patch.id !== id || patch.groupId && patch.groupId !== overlay.groupId) continue;
        overlays.set(id, { ...overlay, ...patch });
      }
      return true;
    },
    removeOverlay: (filter?: { id?: string }) => {
      if (filter?.id) return overlays.delete(filter.id);
      overlays.clear();
      return true;
    },
    getDataList: () => [
      { timestamp: 300_000, open: 95, high: 101, low: 94, close: 100 },
      { timestamp: 600_000, open: 100, high: 104, low: 99, close: 103 }
    ],
    getYAxes: () => [{ convertToPixel: (value: number) => 100 - value }],
    getVisibleRange: () => ({ from: 0, to: 2 }),
    scrollToTimestamp: () => {},
    getBarSpace: () => ({ bar: 10 }),
    getSize: () => ({ width: 300 }),
    convertToPixel: (anchors: { timestamp: number; value: number }[]) =>
      anchors.map(anchor => ({ x: anchor.timestamp * 10, y: 100 - anchor.value })),
    convertFromPixel: (points: { x: number; y: number }[]) =>
      points.map(point => ({ timestamp: point.x / 10, value: 100 - point.y }))
  } as unknown as Chart;
  const api = {
    drawings: async (instrument: Instrument) => store.drawings(instrument),
    saveDrawing: async (instrument: Instrument, drawing: Drawing) => store.saveDrawing(instrument, drawing),
    applyDrawings: async (...args: Parameters<MarketApi['applyDrawings']>) => store.applyDrawings(...args),
    removeDrawing: async (instrument: Instrument, id: string) => store.removeDrawing(instrument, id)
  } as MarketApi;
  const controller = new ChartDrawings(chart, api, () => {}, () => {}, async () => null, assert.fail, undefined, undefined, options);
  return { reference, store, controller, overlays, chart };
}

test('exact placement stages standard drawings and only Save creates an undoable record', async () => {
  const initial: Drawing = { id: 'one', kind: 'level', text: '', anchors: [{ timestamp: 300_000, value: 100 }] };
  const { reference, store, controller, overlays } = drawingHarness(initial);
  try {
    await controller.show(reference);
    for (const [kind, count] of [['level', 1], ['zone', 2], ['parallelChannel', 3], ['path', 2]] as const) {
      const draft = controller.beginExactPlacement(kind)!;
      assert.equal(draft.anchors.length, count);
      assert.ok(overlays.has(draft.id));
      assert.equal(controller.count, 1);
      assert.deepEqual(store.drawings(reference), [initial]);
      controller.clearPreview(draft.id);
      assert.equal(overlays.has(draft.id), false);
    }

    const draft = controller.beginExactPlacement('zone')!;
    const anchors = [{ timestamp: 300_000, value: 92 }, { timestamp: 600_000, value: 104 }];
    await controller.commitExactPlacement(draft.id, { anchors });
    assert.deepEqual(store.drawings(reference).find(item => item.id === draft.id)?.anchors, anchors);
    await controller.replay('undo');
    assert.deepEqual(store.drawings(reference), [initial]);
  } finally { store.close(); }
});

test('canceling either exact position direction or changing instrument discards the draft', async () => {
  const initial: Drawing = { id: 'one', kind: 'level', text: '', anchors: [{ timestamp: 300_000, value: 100 }] };
  const { reference, store, controller, overlays } = drawingHarness(initial);
  try {
    await controller.show(reference);
    for (const kind of ['longPosition', 'shortPosition'] as const) {
      const draft = controller.beginExactPlacement(kind)!;
      assert.equal(draft.anchors.length, 4);
      assert.ok(draft.position);
      assert.ok(overlays.has(draft.id));
      controller.clearPreview(draft.id);
      assert.equal(overlays.has(draft.id), false);
      await controller.replay('undo');
      assert.deepEqual(store.drawings(reference), [initial]);
    }

    const draft = controller.beginExactPlacement('shortPosition')!;
    const other = 'demo:ETHUSDT';
    await controller.show(other);
    await assert.rejects(controller.commitExactPlacement(draft.id, {}), /черновик/i);
    assert.deepEqual(store.drawings(reference), [initial]);
    assert.deepEqual(store.drawings(other), []);
  } finally { store.close(); }
});

test('additive selection toggles handles and bulk operations keep the unselected drawing', async () => {
  const a: Drawing = { id: 'a', kind: 'level', text: '', anchors: [{timestamp: 1, value: 9}] };
  const {controller, store, reference, overlays} = drawingHarness(a);
  try {
    for (const id of ['b','c']) store.saveDrawing(reference,{...a,id});
    await controller.show(reference);
    controller.select('a'); controller.select('b',true);
    assert.deepEqual([...controller.selectedIds], ['a','b']);
    assert.ok((overlays.get('a')?.extendData as {selected:boolean}).selected);
    controller.select('a',true);
    assert.deepEqual([...controller.selectedIds], ['b']);
    controller.selectIds(['a','b']);
    await Promise.all([...controller.selectedIds].map(id=>controller.update({hidden:true},id)));
    assert.deepEqual(store.drawings(reference).filter(d=>d.hidden).map(d=>d.id),['a','b']);
    await Promise.all([...controller.selectedIds].map(id=>controller.remove(id)));
    assert.deepEqual(store.drawings(reference).map(d=>d.id),['c']);
  } finally {store.close();}
});

test('drawing history restores edited and removed drawings and discards redo after a new edit', async () => {
  const original: Drawing = {id:'line', kind:'level', text:'', anchors:[{timestamp:1,value:9}]};
  const {controller,store,reference,overlays}=drawingHarness(original);
  try {
    await controller.show(reference);
    await controller.update({text:'Edited'},original.id);
    await controller.remove(original.id);
    await controller.replay('undo');
    assert.equal(store.drawings(reference)[0].text,'Edited');
    assert.ok(overlays.has(original.id));
    await controller.replay('undo');
    assert.deepEqual(store.drawings(reference),[original]);
    await controller.replay('redo');
    assert.equal(store.drawings(reference)[0].text,'Edited');
    await controller.update({text:'New branch'},original.id);
    await controller.replay('redo');
    assert.equal(store.drawings(reference)[0].text,'New branch');
  } finally {store.close();}
});

test('drawing history follows the instrument and can undo a newly created drawing', async () => {
  const original: Drawing = {id:'line', kind:'level', text:'', anchors:[{timestamp:1,value:9}]};
  const {controller,store,reference}=drawingHarness(original);
  try {
    await controller.show(reference);
    const copy = await controller.duplicate(original.id);
    assert.ok(copy);
    await controller.show('demo:ETHUSDT');
    await controller.replay('undo');
    assert.equal(store.drawings(reference).length,2);
    await controller.show(reference);
    await controller.replay('undo');
    assert.deepEqual(store.drawings(reference),[original]);
    await controller.replay('redo');
    assert.ok(store.drawings(reference).some(item=>item.id===copy.id));
  } finally {store.close();}
});

test('persists queued edits in order if the user switches symbols before the write starts', async () => {
  const original: Drawing = { id: 'zone', kind: 'zone', text: '', anchors: [{ timestamp: 1, value: 9 }, { timestamp: 2, value: 8 }] };
  const { controller, store, reference } = drawingHarness(original);
  try {
    await controller.show(reference);
    await Promise.all([
      controller.update({ name: 'Review area', style: { width: 4 } }, original.id),
      controller.update({ locked: true, style: { dash: 'dotted' } }, original.id),
      controller.show('demo:ETHUSDT')
    ]);
    assert.deepEqual(store.drawings(reference), [{
      ...original, name: 'Review area', locked: true, style: { ...DEFAULT_DRAWING_STYLE, width: 4, dash: 'dotted' }
    }]);
    assert.deepEqual(store.drawings('demo:ETHUSDT'), []);
  } finally {
    store.close();
  }
});

test('previews appearance without persisting it and restores the prior overlay on cancel', async () => {
  const original: Drawing = { id: 'line', kind: 'level', text: 'Support', anchors: [{ timestamp: 1, value: 9 }] };
  const { controller, store, reference, overlays } = drawingHarness(original);
  try {
    await controller.show(reference);
    controller.select(original.id);
    controller.preview(original.id, { text: 'Draft', style: { stroke: '#102030' } });
    assert.equal(overlays.get(original.id)?.styles?.line?.color, '#102030');
    assert.deepEqual(store.drawings(reference), [original]);
    controller.clearPreview(original.id);
    assert.equal(overlays.get(original.id)?.styles?.line?.color, DEFAULT_DRAWING_STYLE.stroke);
  } finally {
    store.close();
  }
});

test('duplicates a selected drawing with independent persistence and an unlocked copy', async () => {
  const original: Drawing = { id: 'line', kind: 'level', text: 'Support', locked: true, anchors: [{ timestamp: 1, value: 9 }] };
  const { controller, store, reference, overlays } = drawingHarness(original);
  try {
    await controller.show(reference);
    controller.select(original.id);
    const copy = await controller.duplicate();
    assert.ok(copy && copy.id !== original.id);
    assert.equal(copy.locked, false);
    assert.deepEqual(copy.anchors, original.anchors);
    assert.ok(overlays.has(copy.id));
    await controller.update({ text: 'Resistance' });
    assert.equal(store.drawings(reference).find(drawing => drawing.id === original.id)?.text, 'Support');
    assert.equal(store.drawings(reference).find(drawing => drawing.id === copy.id)?.text, 'Resistance');
  } finally {
    store.close();
  }
});

test('arrow movements follow chart axes and respect drawing locking', async () => {
  const original: Drawing = { id: 'line', kind: 'trend', text: '',
    anchors: [{ timestamp: 1, value: 9 }, { timestamp: 3, value: 7 }] };
  const { controller, store, reference } = drawingHarness(original);
  try {
    await controller.show(reference);
    controller.select(original.id);
    await Promise.all([controller.nudge(1, 0), controller.nudge(1, 0), controller.nudge(0, -1)]);
    const [moved] = store.drawings(reference);
    assert.deepEqual(moved.anchors, [{ timestamp: 3, value: 10 }, { timestamp: 5, value: 8 }]);
    await controller.update({ locked: true });
    await controller.nudge(0, 1);
    assert.deepEqual(store.drawings(reference), [{ ...moved, locked: true }]);
  } finally {
    store.close();
  }
});

test('drawing edits use the live magnet preference and release the temporary Ctrl override', async () => {
  const original: Drawing = { id: 'line', kind: 'level', text: '', anchors: [{ timestamp: 1, value: 9 }] };
  const { controller, store, reference, overlays, chart } = drawingHarness(original);
  try {
    await controller.show(reference);
    const move = (value: number) => {
      const points = [{ timestamp: 300_000, value }];
      const event = { chart, overlay: { points }, figure: { key: 'overlay_figure_point_0' } } as OverlayEvent<unknown>;
      overlays.get(original.id)?.onPressedMoving?.(event);
      return points[0].value;
    };
    assert.equal(move(112.3), 112.3);
    controller.setSnapMode('weak');
    assert.equal(move(100.8), 101);
    assert.equal(move(112.3), 112.3);
    controller.setTemporarySnap(true);
    assert.equal(move(112.3), 101);
    controller.setTemporarySnap(false);
    assert.equal(move(112.3), 112.3);
    controller.setSnapMode('strong');
    assert.equal(move(112.3), 101);
  } finally {
    store.close();
  }
});

test('one undo and redo move the entire bulk deletion even above the history cap', async context => {
  for (const count of [3, 101, 250]) await context.test(`${count} drawings`, async () => {
    const seed: Drawing = { id: 'item-000', kind: 'level', text: 'saved', anchors: [{ timestamp: 1, value: 10 }], style: DEFAULT_DRAWING_STYLE };
    const { controller, store, reference, overlays } = drawingHarness(seed);
    try {
      for (let n = 1; n < count; n++) {
        store.saveDrawing(reference, { ...seed, id: `item-${String(n).padStart(3, '0')}`, hidden: n % 4 === 0 });
      }
      await controller.show(reference);
      const expected = store.drawings(reference);
      await controller.removeAll();
      assert.equal(store.drawings(reference).length, 0);
      await controller.replay('undo');
      assert.deepEqual(store.drawings(reference), expected);
      assert.equal(overlays.size, count);
      await controller.replay('redo');
      assert.equal(store.drawings(reference).length, 0);
      assert.equal(overlays.size, 0);
    } finally {
      store.close();
    }
  });
});

for (const property of ['hidden','locked'] as const) {
  test('multi-select '+property+' preserves mixed values on undo and excludes other rows', async () => {
    const seed: Drawing = { id:'first', kind:'level', text:'', anchors:[{timestamp:1,value:10}] };
    const {controller,store,reference,overlays}=drawingHarness(seed);
    try {
      store.saveDrawing(reference,{...seed,id:'second',[property]:true});
      store.saveDrawing(reference,{...seed,id:'third'});
      store.saveDrawing(reference,{...seed,id:'other'});
      await controller.show(reference);
      const ids=['first','second','third'];
      controller.selectIds(ids);
      const before=store.drawings(reference);
      await controller.toggleMany(ids,property);
      const after=store.drawings(reference);
      assert.equal(after.filter(d=>d[property]).length,3);
      assert.equal(Boolean(after.find(d=>d.id==='other')?.[property]),false);
      assert.deepEqual([...controller.selectedIds],ids);
      await controller.replay('undo');
      assert.deepEqual(store.drawings(reference),before);
      await controller.replay('redo');
      assert.deepEqual(store.drawings(reference),after);
      await Promise.all([controller.toggleMany(ids,property),controller.toggleMany(ids,property)]);
      assert.deepEqual(store.drawings(reference),after);
      for (const id of ids) assert.equal(property==='hidden' ? overlays.get(id)?.visible : overlays.get(id)?.lock,property==='locked');
    } finally {store.close();}
  });
}

test('multi-select hidden legacy group leaves unselected members hidden and restores the mask on undo', async () => {
  const seed: Drawing = { id:'first', kind:'level', text:'', anchors:[{timestamp:1,value:10}] };
  const group={hidden:true,locked:false};
  const {controller,store,reference,overlays}=drawingHarness(seed,{
    groupFlags:()=>group,
    prepareVisibility:()=>group.hidden ? {
      changes:new Map(['first','second','other'].map(id=>[id,true] as const)),
      replayGroup: direction=>{group.hidden=direction==='undo';}
    } : {changes:new Map()}
  });
  try {
    store.saveDrawing(reference,{...seed,id:'second'});
    store.saveDrawing(reference,{...seed,id:'other'});
    await controller.show(reference);
    const ids=['first','second'];
    const before=store.drawings(reference);
    await Promise.all([controller.toggleMany(ids,'hidden'),controller.toggleMany(ids,'hidden')]);
    assert.ok(store.drawings(reference).every(d=>d.hidden));
    await controller.replay('undo');
    assert.equal(group.hidden,false);
    assert.deepEqual(store.drawings(reference).filter(d=>d.hidden).map(d=>d.id),['other']);
    assert.equal(overlays.get('other')?.visible,false);
    assert.equal(overlays.get('second')?.visible,true);
    await controller.replay('undo');
    assert.equal(group.hidden,true);
    assert.deepEqual(store.drawings(reference),before);
  } finally {store.close();}
});

test('multi-select lock respects inherited locks and never changes the group', async () => {
  const seed: Drawing = { id:'member', kind:'level', text:'', anchors:[{timestamp:1,value:10}] };
  const group={hidden:false,locked:true};
  const {controller,store,reference}=drawingHarness(seed,{groupFlags:id=>id==='member'?group:undefined});
  try {
    store.saveDrawing(reference,{...seed,id:'outside'});
    await controller.show(reference);
    await controller.toggleMany(['member','outside'],'locked');
    assert.deepEqual(store.drawings(reference).filter(d=>d.locked).map(d=>d.id),['outside']);
    await controller.toggleMany(['member','outside'],'locked');
    assert.equal(store.drawings(reference).some(d=>d.locked),false);
    assert.equal(group.locked,true);
  } finally {store.close();}
});

test('group flags hide overlays and prevent nudging without changing individual drawing flags', async () => {
  const initial: Drawing = { id: 'member', kind: 'level', text: '', anchors: [{ timestamp: 1, value: 10 }] };
  const group = { hidden: true, locked: true };
  const inherited = { groupFlags: (id: string) => id === 'outside' ? undefined : group };
  const { controller, store, reference, overlays } = drawingHarness(initial, inherited);
  try {
    store.saveDrawing(reference, { ...initial, id: 'independent', hidden: true, locked: true });
    store.saveDrawing(reference, { ...initial, id: 'outside' });
    await controller.show(reference);
    assert.equal(overlays.get('member')?.visible, false);
    assert.equal(overlays.get('member')?.lock, true);
    assert.equal(overlays.get('outside')?.visible, true);
    assert.equal(overlays.get('outside')?.lock, false);
    group.hidden = false;
    controller.refreshGroupState(['member','independent']);
    controller.select('member');
    await controller.nudge(0, 2);
    assert.equal(store.drawings(reference).find(item => item.id === 'member')?.anchors[0].value, 10);
    group.locked = false;
    controller.refreshGroupState(['member','independent']);
    await controller.nudge(0, 2);
    const saved = store.drawings(reference);
    assert.equal(saved.find(item => item.id === 'member')?.anchors[0].value, 8);
    assert.equal(overlays.get('independent')?.visible, false);
    assert.equal(overlays.get('independent')?.lock, true);
  } finally {
    store.close();
  }
});

test('workspace drawing visibility leaves object-level flags intact across edits and symbols', async () => {
  const shown: Drawing = { id: 'shown', kind: 'level', text: '', anchors: [{ timestamp: 1, value: 9 }] };
  const hidden: Drawing = { ...shown, id: 'hidden', hidden: true, locked: true };
  const { controller, store, reference, overlays } = drawingHarness(shown);
  try {
    store.saveDrawing(reference, hidden);
    store.saveDrawing('demo:ETHUSDT', shown);
    await controller.show(reference);
    assert.equal(overlays.get(shown.id)?.visible, true);
    controller.setDrawingsHidden(true);
    await controller.update({ name: 'Review line' }, shown.id);
    assert.equal(overlays.get(shown.id)?.visible, false);
    assert.equal(overlays.get(hidden.id)?.visible, false);
    assert.equal(overlays.get(hidden.id)?.lock, true);
    await controller.show('demo:ETHUSDT');
    assert.equal(overlays.get(shown.id)?.visible, false);
    await controller.show(reference);
    controller.setDrawingsHidden(false);
    assert.equal(overlays.get(shown.id)?.visible, true);
    assert.equal(overlays.get(hidden.id)?.visible, false);
    assert.deepEqual(store.drawings(reference), [hidden, { ...shown, name: 'Review line' }]);
  } finally {
    store.close();
  }
});
