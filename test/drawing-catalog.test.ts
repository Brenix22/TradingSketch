import assert from 'node:assert/strict';
import test from 'node:test';
import { addedDrawingIds, addedDrawings } from '../src/drawing-catalog.ts';
import { DRAWING_TOOLS, drawingFigures } from '../src/drawing-tools.ts';
import { drawingRecord } from '../src/drawing-record.ts';
import { DRAWING_ANCHORS, minimumDrawingAnchors, type Anchor } from '../src/model.ts';

const time = Date.UTC(2026,0,1);
const bounds = {width:700,height:400};
const bars = Array.from({length:12},(_,i)=>({timestamp:time+i*300000,open:12+i,high:16+i,low:10+i,close:14+i,volume:20+i}));
const pixel = (point:Anchor)=>({x:40+(point.timestamp-time)/300000*42,y:330-point.value*10});
const series = {bars,pixel};

test('added drawing tools have distinct IDs, catalog metadata, valid anchors and visible selectable geometry', () => {
  assert.equal(new Set(DRAWING_TOOLS.map(item=>item.id)).size,DRAWING_TOOLS.length);
  for (const kind of addedDrawingIds) {
    assert.equal(DRAWING_ANCHORS[kind],addedDrawings[kind][0]);
    const points = Array.from({length:minimumDrawingAnchors(kind)},(_,i)=>({timestamp:bars[i*2%bars.length].timestamp,
      value:14+i+(i%2 ? 3 : 0)}));
    for (let i=1;i<=points.length;i++) {
      const anchors = points.slice(0,i);
      const figures = drawingFigures(kind,anchors.map(pixel),bounds,'',undefined,undefined,false,false,anchors,series);
      assert.doesNotMatch(JSON.stringify(figures),/:null\b/,kind);
      if (i===points.length) assert.ok(figures.some(figure=>figure.type!=='text'),kind);
    }
    assert.equal(JSON.parse(drawingRecord({id:kind,kind,anchors:points,text:''})).kind,kind);
  }
});

test('anchored VWAP weighs typical prices by actual candle volume', () => {
  const data = [
    {timestamp:time,open:10,high:12,low:9,close:9,volume:1},
    {timestamp:time+300000,open:14,high:15,low:13,close:14,volume:3}
  ];
  const anchor = {timestamp:time,value:10};
  const figures = drawingFigures('anchoredVwap',[pixel(anchor)],bounds,'',undefined,undefined,false,false,[anchor],{bars:data,pixel});
  assert.deepEqual(figures[0].attrs,{coordinates:[pixel(anchor),pixel({timestamp:time+300000,value:13})]});
});
