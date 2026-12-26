import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialFib, noteSettings, noteStyle, validDrawingSettings } from '../src/drawing-settings.ts';
import { compatiblePreset } from '../src/drawing-templates.mts';
import { drawingFigures, noteTextLayout } from '../src/drawing-tools.ts';
import { DEFAULT_DRAWING_STYLE, type DrawingStyle } from '../src/model.ts';
import { MarketStore } from '../src/data.ts';

const bounds = { width: 400, height: 360 };
const points = [{ x: 70, y: 150 }, { x: 120, y: 50 }, { x: 110, y: 100 }];
const style: DrawingStyle = { ...DEFAULT_DRAWING_STYLE, extent: 'both', intervals: ['5m'], fib: {
  ...initialFib('fibRetracement'), levels: [{ ratio: -.25, enabled: true, color: '#13579a' }, { ratio: 1, enabled: false }] } };

test('chart text keeps explicit lines, wraps long text, and draws one colored box around its lines', () => {
  const text = 'Lengthy unbroken ' + 'x'.repeat(50) + '\nLast line';
  const styled = { ...noteStyle, note: { ...noteSettings, wrap:true, background:true, border:true, bold:true, italic:true } };
  const wrapped = noteTextLayout(text,styled);
  assert.equal(noteTextLayout(text,noteStyle).rows.length,2);
  assert.ok(wrapped.rows.length > 2);
  assert.equal(wrapped.rows.at(-1),'Last line');
  const [box,...labels] = drawingFigures('note',points.slice(0,1),bounds,text,undefined,styled);
  assert.equal(box.key,'note-body');
  assert.deepEqual(box.styles,{style:'stroke_fill',color:'#2962ff33',borderColor:'#747474',borderSize:1,borderStyle:'solid'});
  assert.deepEqual(labels.map(label=>(label.attrs as {text:string}).text),wrapped.rows);
});

test('text formatting survives storage and stays within text templates', () => {
  const store = new MarketStore(':memory:');
  const style = { ...noteStyle, note: { ...noteSettings, wrap:true, background:true } };
  const drawing = { id:'text', kind:'note' as const, anchors:[{timestamp:1,value:2}], text:'A\nB', style };
  try {
    store.saveDrawing('demo:BTCUSDT',drawing);
    assert.deepEqual(store.drawings('demo:BTCUSDT'),[drawing]);
    assert.equal(validDrawingSettings(style),true);
    assert.equal(validDrawingSettings({...style,note:{...style.note,wrap:1} as unknown as typeof style.note}),false);
    assert.deepEqual(compatiblePreset('note','note',{style},{}).style?.note,style.note);
    assert.equal(compatiblePreset('note','zone',{style},{}).style?.note,undefined);
  } finally { store.close(); }
});

test('custom retracement ratio projects from the end of the move and spans the viewport', () => {
  const figures = drawingFigures('fibRetracement', points, bounds, '', undefined, style);
  assert.equal(figures.length, 2);
  assert.deepEqual(figures[0].attrs, { coordinates: [{ x: 0, y: 25 }, { x: 400, y: 25 }] });
  assert.deepEqual(figures[0].styles, { color: '#13579a' });
  assert.equal((figures[1].attrs as {text: string}).text, '-0.25');
});

test('reverse levels, independent trend style and label visibility all change geometry', () => {
  const reversed = { ...style, labels: false, fib: { ...style.fib!, reverse: true, guide: true, guideColor: '#ff00ff', guideWidth: 3 } };
  const [guide, level, ...more] = drawingFigures('fibRetracement', points, bounds, '', undefined, reversed);
  assert.deepEqual(guide.styles, { color: '#ff00ff', size: 3, style: 'dashed', dashedValue: [6,4] });
  assert.deepEqual(level.attrs, { coordinates: [{ x: 0, y: 175 }, { x: 400, y: 175 }] });
  assert.deepEqual(more, []);
});

test('extension projects custom ratios from the third anchor', () => {
  const [level] = drawingFigures('fibExtension', points, bounds, '', undefined, style);
  assert.deepEqual(level.attrs, { coordinates: [{x:0,y:125},{x:400,y:125}] });
});

test('channel lines obey enabled ratios and custom color', () => {
  const figures = drawingFigures('fibChannel', points, bounds, '', undefined, style);
  assert.deepEqual(figures.map(f => f.type), ['polygon','line','text']);
  assert.deepEqual(figures[1].styles, { color: '#13579a' });
});

test('legacy fib geometry preserves the opening anchor as zero', () => {
  const figures = drawingFigures('fibRetracement', points, bounds);
  assert.deepEqual(figures[0].attrs, { coordinates: [{ x: 70, y: 150 }, { x: 120, y: 150 }] });
});

test('drawing settings survive SQLite and invalid ratios, guides and intervals are rejected', () => {
  const store = new MarketStore(':memory:');
  try {
    const item = { id: 'custom', kind: 'fibRetracement' as const, text: '', style,
      anchors: [{timestamp:1,value:1},{timestamp:2,value:2}] };
    store.saveDrawing('demo:BTCUSDT',item);
    assert.deepEqual(store.drawings('demo:BTCUSDT'),[item]);
    assert.ok(validDrawingSettings(style));
    for (const invalid of [{ ...style, intervals:['0h'] }, { ...style, fib:{...style.fib,guideWidth:0} },
      { ...style, fib:{...style.fib,levels:[{enabled:true,ratio:Infinity}]} }]) {
      assert.equal(validDrawingSettings(invalid as DrawingStyle),false);
    }
  } finally { store.close(); }
});

test('templates share common style across tools and Fibonacci levels only across Fibonacci tools', () => {
  const trend = compatiblePreset('fibRetracement','trend',{style},{});
  assert.equal(trend.style?.fib,undefined);
  assert.deepEqual(trend.style?.intervals,['5m']);
  assert.equal(trend.style?.extent,'both');
  assert.deepEqual(compatiblePreset('fibRetracement','fibChannel',{style},{}).style?.fib,style.fib);
  assert.deepEqual(compatiblePreset('trend','fibChannel',trend,{style}).style?.fib,style.fib);
});
