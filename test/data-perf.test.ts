import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MarketStore} from '../src/data.ts';
import type {Bar,Drawing} from '../src/model.ts';

const instrument='import:BTCUSDT';
const bars:Bar[]=Array.from({length:2100},(_,i)=>({
  timestamp:Date.UTC(2026,0,1)+i*60000,open:11.5+i,high:13+i,low:10+i,close:12+i,volume:i+.125
}));
function fixture(t:{after:(fn:()=>void)=>void}){
  const store=new MarketStore(':memory:');
  t.after(()=>store.close());
  return store;
}

test('history paging keeps exact OHLCV and exclusive bounds across interleaved symbols',t=>{
  const db=fixture(t);
  db.putBars(instrument,'1m',bars);
  db.putBars('import:ETHUSDT','1m',bars.slice(0,2));
  const last=db.bars(instrument,'1m',501);
  assert.deepEqual(last,bars.slice(-501));
  assert.deepEqual(db.bars('import:ETHUSDT','1m',501),bars.slice(0,2));
  assert.deepEqual(db.bars(instrument,'1m',501,last[0].timestamp),bars.slice(-1002,-501));
  assert.deepEqual(db.bars(instrument,'1m',1,bars[0].timestamp),[]);
  assert.deepEqual(db.bars(instrument,'1m'),bars);
  const update={...bars.at(-1)!,volume:42.75};
  db.putBars(instrument,'1m',[update]);
  assert.deepEqual(db.bars(instrument,'1m',1),[update]);
  assert.deepEqual(last.at(-1),bars.at(-1));
});

test('stored intervals skip runs of candles, isolate markets and see new imports',t=>{
  const db=fixture(t);
  db.putBars('demo:BTCUSDT','5m',bars.slice(0,1));
  assert.deepEqual(db.storedIntervals(instrument),[]);
  db.putBars(instrument,'1m',bars);
  assert.deepEqual(db.storedIntervals(instrument),['1m']);
  for(const tf of ['2h','15m','127m','1M'] as const)db.putBars(instrument,tf,bars.slice(0,1));
  assert.deepEqual(db.storedIntervals(instrument),['127m','15m','1M','1m','2h']);
  assert.deepEqual(db.storedIntervals('demo:BTCUSDT'),['5m']);
});

test('a failed drawing batch rolls back and subsequent saves and deletions still work',t=>{
  const db=fixture(t);
  const a:Drawing={id:'a',kind:'level',text:'A',anchors:[{timestamp:bars[0].timestamp,value:15}]};
  const b={...a,id:'b',text:'B'};
  db.saveDrawing(instrument,a);
  const invalid={...b,id:null} as unknown as Drawing;
  assert.throws(()=>db.applyDrawings(instrument,{removals:['a'],upserts:[b,invalid]}));
  assert.deepEqual(db.drawings(instrument),[a]);
  db.applyDrawings(instrument,{removals:['a'],upserts:[b]});
  assert.deepEqual(db.drawings(instrument),[b]);
});
