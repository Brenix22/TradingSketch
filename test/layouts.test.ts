import test from 'node:test';
import assert from 'node:assert/strict';
import { cells, layouts, defaultLinks, readArrangement } from '../src/layouts.ts';

test('layout cells cover the whole plot exactly once, including unequal splits',()=>{
  assert.equal(new Set(layouts).size,layouts.length);
  for (const mode of layouts) {
    const rects=cells(mode,.37);
    assert.ok(rects.length<=16);
    assert.ok(Math.abs(rects.reduce((sum,r)=>sum+r.w*r.h,0)-1)<1e-8);
    for(const [i,r] of rects.entries()) {
      assert.ok(r.x>=0 && r.y>=0 && r.x+r.w<=1.00001 && r.y+r.h<=1.00001);
      for(const s of rects.slice(i+1)) {
        assert.ok(r.x+r.w<=s.x+1e-8 || s.x+s.w<=r.x+1e-8 || r.y+r.h<=s.y+1e-8 || s.y+s.h<=r.y+1e-8);
      }
    }
  }
  assert.equal(cells('c11',.4)[1].x,.4);
  assert.equal(cells('r11',.4)[1].y,.4);
});
test('recover a tab from a damaged layout without mistaking hidden charts for the active chart',()=>{
  const read=(raw:unknown)=>readArrangement(raw,n=>typeof n==='number'?n:undefined);
  const two={mode:'r11',selected:1,panels:[1,2],ratio:.5,links:defaultLinks};
  assert.deepEqual(read(two),two);
  assert.equal(read({...two,mode:'c1'})?.selected,0);
  assert.equal(read({...two,ratio:88})?.ratio,.82);
  assert.equal(read({...two,mode:'x'}),undefined);
  assert.equal(read({...two,panels:[1]}),undefined);
  assert.equal(read({...two,panels:[1,'bad']}),undefined);
  assert.equal(read({...two,panels:Array(17).fill(1)}),undefined);
});
