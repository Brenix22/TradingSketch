import { join } from 'node:path';
import { open, unlink } from 'node:fs/promises';

export async function saveChart(directory: string, symbol: string, png: Uint8Array, date = new Date()) {
  const prefix = symbol.replace(/[^\p{L}\p{N}_-]/gu, '').slice(0,64) || 'TradingSketch';
  const pad = (n: number) => String(n).padStart(2,'0');
  const stamp = [date.getFullYear(),pad(date.getMonth()+1),pad(date.getDate())].join('-') + '_' +
    [date.getHours(),date.getMinutes(),date.getSeconds()].map(pad).join('-');
  for (let i=0; i<1000; i++) {
    const path = join(directory, prefix + '_' + stamp + (i ? ' (' + i + ')' : '') + '.png');
    let file;
    try { file = await open(path, 'wx'); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    try {
      try { await file.writeFile(png); }
      finally { await file.close(); }
    } catch (error) {
      await unlink(path).catch(() => {});
      throw error;
    }
    return path;
  }
  throw new Error('Too many files with the same name');
}
