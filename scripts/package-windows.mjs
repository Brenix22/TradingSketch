import {packager} from '@electron/packager';
import {mkdtemp, mkdir, writeFile, copyFile, readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const pkg=JSON.parse(await readFile('package.json','utf8'));
const stage=await mkdtemp(join(tmpdir(),'tradingsketch-'));
for(const dir of ['ui','dist'])await mkdir(join(stage,dir));
const {name,version,main,license,productName,description}=pkg;
await writeFile(join(stage,'package.json'),JSON.stringify({name,version,main,license,productName,description}));
for(const f of await readdir('ui'))if(/^(index\.html|icon\.png|[a-z-]+\.css)$/.test(f))await copyFile('ui/'+f,join(stage,'ui',f));
for(const f of await readdir('src'))if(f.endsWith('.ts')&&!f.endsWith('.d.ts')){
  const js=f.slice(0,-3)+'.js';
  await copyFile('dist/'+js,join(stage,'dist',js));
}
await copyFile('dist/ui.js',join(stage,'dist/ui.js'));
const [out]=await packager({dir:stage,name:productName,platform:'win32',arch:'x64',electronVersion:pkg.devDependencies.electron,icon:'ui/icon.ico',out:'release/v'+version,asar:true,prune:false,overwrite:true});
for(const f of ['LICENSE','NOTICE'])await copyFile(f,join(out,'TradingSketch-'+f+'.txt'));
console.log('Packaged',out);
