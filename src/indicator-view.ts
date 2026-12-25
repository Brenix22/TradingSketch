import { DURATIONS, type Interval } from './model.ts';

export const units = {
  m:['Минуты',1439], h:['Часы',23], d:['Дни',365], w:['Недели',52], M:['Месяцы',12]
} as const;
export type Unit=keyof typeof units;
export type Ranges=Partial<Record<Unit, [number,number] | false>>;
export type IndicatorView={
  ranges?:Ranges; labels?:boolean; lines?:boolean; values?:boolean; args?:boolean; scale?:boolean;
  digits?:number; layer?:number; pane?:'chart'|'own'; side?:'left'|'right'; order?:number;
  collapsed?:boolean; paneHeight?:number;
  widths?:number[]; muted?:number[];
};
export function normalizeView(value:unknown):IndicatorView|undefined{
  if(!value||typeof value!=='object')return;
  const raw=value as IndicatorView;
  const view:IndicatorView={};
  for(const key of ['labels','lines','values','args','scale'] as const){
    if(typeof raw[key]==='boolean')view[key]=raw[key];
  }
  if(raw.collapsed===true)view.collapsed=true;
  if(typeof raw.paneHeight==='number'&&Number.isInteger(raw.paneHeight)&&raw.paneHeight>0&&raw.paneHeight<=32768)view.paneHeight=raw.paneHeight;
  if(raw.pane==='own'||raw.pane==='chart')view.pane=raw.pane;
  if(raw.side==='left'||raw.side==='right')view.side=raw.side;
  if(Number.isSafeInteger(raw.layer))view.layer=raw.layer;
  if(Number.isSafeInteger(raw.order))view.order=raw.order;
  if(typeof raw.digits==='number'&&Number.isInteger(raw.digits)&&raw.digits>=0&&raw.digits<=10)view.digits=raw.digits;
  if(Array.isArray(raw.widths))view.widths=raw.widths.map(w=>Number.isInteger(w)&&w>=1&&w<=10?w:1);
  if(Array.isArray(raw.muted))view.muted=raw.muted.filter(i=>Number.isInteger(i)&&i>=0);
  if(raw.ranges){
    view.ranges={};
    for(const u of Object.keys(units) as Unit[]){
      const limit=raw.ranges[u];
      if(limit===false)view.ranges[u]=false;
      else if(Array.isArray(limit)&&limit.length===2&&limit.every(Number.isInteger)&&limit[0]>=1&&limit[1]<=units[u][1]&&limit[0]<=limit[1])
        view.ranges[u]=[limit[0],limit[1]];
    }
  }
  return view;
}
export function shown(item:{hidden?:boolean;view?:IndicatorView},interval?:Interval){
  if(item.hidden)return false;
  if(!interval)return true;
  const range=item.view?.ranges?.[interval.slice(-1) as Unit];
  return range===undefined||range!==false&&parseInt(interval)>=range[0]&&parseInt(interval)<=range[1];
}
export function intervalPreset(current:Interval,mode:'all'|'only'|'above'|'below'){
  const output:Ranges={};
  const order=Object.keys(units) as Unit[];
  const unit=current.slice(-1) as Unit,n=parseInt(current);
  for(const u of order){
    if(mode==='all')continue;
    const max=units[u][1];
    if(mode==='only'){output[u]=u===unit?[n,n]:false;continue;}
    // Custom units overlap (e.g. 90m is longer than 1h).
    const ratio=DURATIONS[current]/DURATIONS[`1${u}`];
    if(mode==='above'){
      if(ratio>max)output[u]=false;
      else if(ratio>1)output[u]=[Math.ceil(ratio),max];
    }else{
      if(ratio<1)output[u]=false;
      else if(ratio<max)output[u]=[1,Math.floor(ratio)];
    }
  }
  return output;
}
