import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {imageScale,checkImage} from '../src/chart-image.ts';
import {saveChart} from '../src/save-chart.ts';

const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');

test('snapshot redraws at 3x within the bitmap budget',()=>{
  assert.equal(imageScale(1624,917),3);
  for (const [w,h] of [[3840,2160],[7700,4393],[7500,640]]) {
    const scale=imageScale(w,h);
    assert.ok(scale>=1 && Math.floor(w*scale)*Math.floor(h*scale)<=36_000_000 && w*scale<=8192);
  }
  assert.throws(()=>imageScale(0,800));
});

test('chart export rejects invalid action, content and oversized PNG dimensions',()=>{
  for (const action of ['copy','save']) checkImage(action,'BTCUSDT',pixel);
  assert.throws(()=>checkImage('other','BTCUSDT',pixel));
  assert.throws(()=>checkImage('save','BTCUSDT',pixel.subarray(1)));
  const large=Buffer.from(pixel);
  large.writeUInt32BE(9000,16);
  assert.throws(()=>checkImage('copy','BTCUSDT',large));
});

test('concurrent chart downloads stay in the target directory and never overwrite',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'analogue-png-'));
  try {
    const now=new Date(2026,11,20,12,22,52);
    const files=await Promise.all([1,2].map(()=>saveChart(dir,'../../ETHUSDT',pixel,now)));
    assert.equal(new Set(files).size,2);
    const contents=await Promise.all(files.map(path=>readFile(path)));
    for (const [i,path] of files.entries()) {
      assert.equal(dirname(path),dir);
      assert.match(basename(path),/^ETHUSDT_2026-12-20_12-22-52( \(1\))?\.png$/);
      assert.deepEqual(contents[i],pixel);
    }
  } finally { await rm(dir,{recursive:true,force:true}); }
});
