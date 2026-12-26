import { translate as uiText } from './i18n.ts';
import type {KLineData} from 'klinecharts' with { 'resolution-mode': 'import' };
import {bucketStart,fitsInside,isInterval,shiftBucket,type Interval} from './model.ts';

export const prices={close:uiText('Цена закрытия'),open:uiText('Цена открытия'),high:uiText('Максимум'),low:uiText('Минимум'),hl2:'HL2',hlc3:'HLC3',ohlc4:'OHLC4',hlcc4:'HLCC4'};
export const smoothing={none:uiText('Нет'),SMA:uiText('Простая (SMA)'),BB:uiText('SMA + полосы Боллинджера'),EMA:uiText('Экспоненциальная (EMA)'),RMA:uiText('Сглаженная (RMA)'),WMA:uiText('Взвешенная (WMA)'),VWMA:uiText('По объёму (VWMA)')};
export const strokes={solid:uiText('Сплошная'),dash:uiText('Штриховая'),dot:uiText('Пунктирная')};
export const defaultColors=['#fdd835','#787b86','#787b8680','#787b86','#7e57c21a','#4caf50e6','#4caf5000','#f2364500','#f23645e6','#26a69a','#26a69a14'];
export type RsiOptions={
  source:keyof typeof prices;ma:keyof typeof smoothing;period:number;deviation:number;
  interval?:Interval;wait:boolean;divergence:boolean;levels:number[];
  colors:string[];patterns:(keyof typeof strokes)[];
};
export function rsiOptions(raw?:Partial<RsiOptions>):RsiOptions{
  const valid=(n:unknown,min:number,max:number)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
  const levels=[70,50,30].map((n,i)=>valid(raw?.levels?.[i],0,100)?raw!.levels![i]:n);
  return {
    source:raw?.source&&Object.hasOwn(prices,raw.source)?raw.source:'close',
    ma:raw?.ma&&Object.hasOwn(smoothing,raw.ma)?raw.ma:'SMA',
    period:valid(raw?.period,1,500)&&Number.isInteger(raw?.period)?raw!.period!:14,
    deviation:valid(raw?.deviation,.001,50)?raw!.deviation!:2,
    interval:isInterval(raw?.interval)?raw.interval:undefined,wait:raw?.wait!==false,divergence:raw?.divergence===true,
    levels:levels[0]>levels[1]&&levels[1]>levels[2]?levels:[70,50,30],
    colors:defaultColors.map((fallback,i)=>{
      const c=raw?.colors?.[i];
      return typeof c==='string'&&/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(c)?c:fallback;
    }),
    patterns:Array.from({length:6},(_,i)=>{
      const p=raw?.patterns?.[i];return p&&Object.hasOwn(strokes,p)?p:i>=2&&i<=4?'dash':'solid';
    })
  };
}
function price(b:KLineData,key:RsiOptions['source']){
  switch(key){
    case 'hl2':return (b.high+b.low)/2;
    case 'hlc3':return (b.high+b.low+b.close)/3;
    case 'ohlc4':return (b.open+b.high+b.low+b.close)/4;
    case 'hlcc4':return (b.high+b.low+2*b.close)/4;
    default:return b[key];
  }
}
export type RsiRow={rsi?:number;ma?:number;upper?:number;lower?:number;signal?:{bull:boolean;from:number;to:number}};
export function calculateRsi(bars:KLineData[],length:number,opt:RsiOptions,base:Interval,now=Date.now()):RsiRow[]{
  const target=opt.interval??base;
  if(!fitsInside(base,target))return bars.map(()=>({}));
  const rows:RsiRow[]=[];
  let last:number|undefined,gain=0,loss=0,count=0,average:number|undefined;
  const values:number[]=[],weights:number[]=[];
  let sum=0,squares=0,weighted=0,vol=0,volValue=0;
  const n=opt.period;
  // Only a completed bucket advances the recursive averages. Provisional values use a copy.
  function sample(bar:KLineData,commit:boolean):RsiRow{
    const p=price(bar,opt.source);
    const prev=last;
    if(commit)last=p;
    if(prev===undefined)return {};
    const up=Math.max(0,p-prev),down=Math.max(0,prev-p);
    const g=count<length?gain+up:gain*(length-1)/length+up;
    const l=count<length?loss+down:loss*(length-1)/length+down;
    const ready=count+1>=length;
    if(commit){gain=g;loss=l;count++;}
    if(!ready)return {};
    const rsi=l===0?100:g===0?0:100*g/(g+l);
    const result:RsiRow={rsi};
    if(opt.ma==='none')return result;
    const i=values.length,old=values[i-n]??0,oldVol=weights[i-n]??0,v=bar.volume??0;
    const total=sum+rsi-old,sq=squares+rsi*rsi-old*old;
    const w=weighted+(i>=n?-sum:0)+rsi*Math.min(i+1,n);
    const vs=vol+v-oldVol,vv=volValue+rsi*v-old*oldVol;
    if(i+1>=n){
      const simple=total/n;
      switch(opt.ma){
        case 'EMA':result.ma=(average??rsi)+(rsi-(average??rsi))*2/(n+1);break;
        case 'RMA':result.ma=average===undefined?simple:average+(rsi-average)/n;break;
        case 'VWMA':if(vs>0)result.ma=vv/vs;break;
        case 'WMA':result.ma=w/(n*(n+1)/2);break;
        case 'BB':{
          const d=opt.deviation*Math.sqrt(Math.max(0,sq/n-simple*simple));
          result.upper=simple+d;result.lower=simple-d;result.ma=simple;break;
        }
        default:result.ma=simple;
      }
    }
    if(commit){
      if(opt.ma==='EMA'||opt.ma==='RMA')average=result.ma??(opt.ma==='EMA'?(average??rsi)+(rsi-(average??rsi))*2/(n+1):undefined);
      sum=total;squares=sq;weighted=w;vol=vs;volValue=vv;values.push(rsi);weights.push(v);
    }
    return result;
  }
  const pivots:{bar:KLineData;index:number;value:number}[]=[];
  let priorLow=-1,priorHigh=-1;
  function detect(bar:KLineData,index:number,row:RsiRow){
    if(!opt.divergence||row.rsi===undefined)return;
    pivots.push({bar,index,value:row.rsi});
    const k=pivots.length-6;
    if(k<5)return;
    const p=pivots[k];
    for(const bull of [true,false]){
      let pivot=true;
      for(let j=k-5;j<=k+5;j++){
        const diff=(pivots[j].value-p.value)*(bull?1:-1);
        if(diff<0||(diff===0&&j>k)){pivot=false;break;}
      }
      if(!pivot)continue;
      const prior=bull?priorLow:priorHigh;
      if(bull)priorLow=k;else priorHigh=k;
      if(prior<0||k-prior<5||k-prior>60)continue;
      const a=pivots[prior];
      if(bull?p.value>a.value&&p.bar.low<a.bar.low:p.value<a.value&&p.bar.high>a.bar.high)
        row.signal={bull,from:a.index,to:p.index};
    }
  }
  let bucket:KLineData|undefined,confirmed:RsiRow={};
  for(let i=0;i<bars.length;i++){
    const b=bars[i];
    const start=target===base?b.timestamp:bucketStart(b.timestamp,target);
    if(!bucket||bucket.timestamp!==start){
      if(start!==b.timestamp){rows.push({});continue;}
      bucket={...b};
    }else if(shiftBucket(bars[i-1].timestamp,base)!==b.timestamp){
      bucket=undefined;rows.push({});continue;
    }else{
      bucket.high=Math.max(bucket.high,b.high);bucket.low=Math.min(bucket.low,b.low);
      bucket.close=b.close;bucket.volume=(bucket.volume??0)+(b.volume??0);
    }
    const end=shiftBucket(start,target);
    const complete=shiftBucket(b.timestamp,base)>=end&&(i<bars.length-1||end<=now);
    if(complete){
      const value=sample(bucket,true);
      confirmed={...value};
      detect(bucket,i,value);
      rows.push(value);
    }else rows.push(target!==base&&opt.wait?confirmed:sample(bucket,false));
  }
  return rows;
}
