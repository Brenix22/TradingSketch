import {test} from 'node:test';
import assert from 'node:assert/strict';
import {noteSettings,noteStyle} from '../src/drawing-settings.ts';
import {drawingAxisPrice,noteTextLayout} from '../src/drawing-tools.ts';
import {positionMark} from '../src/position.ts';

test('drawing prices preserve localized digits when alternating charts',()=>{
  for (const locale of ['en-US','ru-RU','en-US']) for(const p of [2,0,8,2]){
    const expected=(12345.1234).toLocaleString(locale,{minimumFractionDigits:p,maximumFractionDigits:p});
    assert.equal(drawingAxisPrice(12345.1234,p,locale),expected);
  }
});

test('panning does not remeasure unchanged notes, but edits, resizing and wrap changes reflow them',()=>{
  let calls=0;
  const context={font:'',measureText:(text:string)=>{
    calls++;
    return {width:Array.from(text).length*(context.font.includes('24px')?40:20)};
  }};
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:()=>({getContext:()=>context})}});
  try{
    const text='🚀123456789ab   abc\r\n\nкириллица';
    const style={...noteStyle,note:{...noteSettings,wrap:true}};
    const first=noteTextLayout(text,style);
    assert.deepEqual(first.rows,['🚀123456789ab','abc','','кириллица']);
    const before=calls;
    first.rows.pop();
    assert.equal(noteTextLayout(text,style).rows.length,4);
    assert.equal(calls,before);
    style.fontSize=24;
    assert.equal(noteTextLayout(text,style).rows[0],'🚀12345');
    style.note.wrap=false;
    assert.equal(noteTextLayout(text,style).rows.length,3);
    assert.deepEqual(noteTextLayout('Новая',style).rows,['Новая']);
    style.note.italic=true;
    assert.equal(noteTextLayout('Новая',style).weight,'italic normal');
  }finally{Reflect.deleteProperty(globalThis,'document');}
});

test('a long open position retains the last valid close inside its time window',()=>{
  const anchors=[100,90,110,100].map((value,i)=>({value,timestamp:i===3?9999:0}));
  const bars=Array.from({length:10001},(_,timestamp)=>({timestamp,high:102,low:99,open:100,close:101}));
  bars[9999].close=NaN;
  bars[10000].high=110;
  assert.deepEqual(positionMark('longPosition',anchors,bars),{timestamp:9998,value:101,enteredAt:0,state:'open'});
});
