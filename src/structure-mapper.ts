import type {KLineData} from 'klinecharts' with { 'resolution-mode': 'import' };

export type MapperOptions={
  internal:boolean;breaks:'none'|'solid'|'dash'|'dot';labels:boolean;
  abbreviations:'text'|'badge';marker:'circle'|'triangle'|'none';size:number;
  swingSize:number;innerSize:number;colors:string[];marks:boolean;lines:boolean;
};
export type MapperPoint={
  index:number;value:number;high:boolean;inner:boolean;
  label:'HH'|'HL'|'LH'|'LL'|'';bull:boolean;breakIndex?:number;breakLabel?:string;breakBull?:boolean;
};
export type MapperRow={points?:MapperPoint[]};

function integer(n:unknown,max:number,fallback:number){
  return typeof n==='number'&&Number.isInteger(n)&&n>=1&&n<=max?n:fallback;
}
export function mapperOptions(raw?:Partial<MapperOptions>):MapperOptions{
  return {
    internal:raw?.internal!==false,
    breaks:raw?.breaks==='none'||raw?.breaks==='solid'||raw?.breaks==='dash'?raw.breaks:'dot',
    labels:raw?.labels===true,abbreviations:raw?.abbreviations==='badge'?'badge':'text',
    marker:raw?.marker==='none'||raw?.marker==='triangle'?raw.marker:'circle',size:integer(raw?.size,10,3),
    swingSize:integer(raw?.swingSize,50,11),innerSize:integer(raw?.innerSize,50,7),
    colors:['#1b5e20','#b00020','#0d47a1','#e65100'].map((fallback,i)=>{
      const color=raw?.colors?.[i];
      return typeof color==='string'&&/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(color)?color:fallback;
    }),
    marks:raw?.marks!==false,lines:raw?.lines!==false
  };
}

// For a pair of equal adjacent wicks prefer the first. The left edge must
// be strictly smaller (larger for a low), so flat runs cannot form pivots.
function pivot(bars:KLineData[],index:number,radius:number,high:boolean){
  const key=high?'high':'low';
  const value=bars[index][key];
  for(let d=1;d<=radius;d++){
    const left=bars[index-d][key],right=bars[index+d][key];
    if(high?left>=value||right>value:left<=value||right<value)return false;
  }
  return true;
}

type Leg={up:boolean;guard:MapperPoint;peak?:MapperPoint;correction?:number};
export function calculateStructure(bars:KLineData[],length:number,opt:MapperOptions,closedCount=bars.length):MapperRow[]{
  // Most candles have no pivot. Only allocate a mutable row for a real mark.
  const empty:MapperRow=Object.freeze({});
  const rows=new Array<MapperRow>(bars.length).fill(empty);
  const radius=length===3?1:2;
  const closed=Math.min(bars.length,closedCount);
  const highs=new Uint8Array(bars.length),lows=new Uint8Array(bars.length);
  for(let i=radius;i<closed-radius;i++){
    highs[i]=+pivot(bars,i,radius,true);
    lows[i]=+pivot(bars,i,radius,false);
  }
  const value=(i:number,high:boolean)=>high?bars[i].high:bars[i].low;
  const beyond=(i:number,level:MapperPoint)=>level.high?bars[i].high>level.value:bars[i].low<level.value;
  const isPivot=(i:number,high:boolean)=>high?highs[i]:lows[i];
  const rejected:MapperPoint[]=[];

  // Run the same machine within each swing correction. Only confirmed
  // extrema are eligible, but a live wick may already breach protection.
  function scan(start:number,end:number,outer?:MapperPoint){
    const points:MapperPoint[]=[];
    const make=(index:number,high:boolean,up:boolean):MapperPoint=>({
      index,value:value(index,high),high,inner:!!outer,bull:outer?up!==outer.bull:up,
      label:high?(up?'HH':'LH'):(up?'HL':'LL')
    });
    let leg:Leg|undefined;
    let pending:{old:Leg;origin:MapperPoint;count:number;alternating:number}|undefined;
    function broken(p:MapperPoint,index:number){
      p.breakIndex??=index;
      p.breakLabel=p.inner?'mbos':'bos';
    }
    if(outer)leg={up:!outer.high,guard:make(start,outer.high,!outer.high)};
    for(let i=outer?start+1:start;i<end;i++){
      if(!leg){
        if(!highs[i]&&!lows[i])continue;
        const up=!highs[i];
        const guard=make(i,!up,up);
        points.push(guard);leg={up,guard};continue;
      }
      if(leg.peak&&beyond(i,leg.guard)&&!pending){
        broken(leg.guard,i);
        pending={old:leg,origin:leg.peak,count:points.length,alternating:0};
        leg={up:!leg.up,guard:leg.peak};
      }
      if(pending&&beyond(i,pending.origin)){
        // A return past the originating extreme before three reversal
        // elements invalidates the tentative segment, preserving both breaks.
        broken(pending.origin,i);
        // A failed swing still separates two stretches of internal structure.
        // Keep its extreme as a boundary without promoting it to a swing.
        if(!outer){
          if(leg.peak)rejected.push(leg.peak);
          points.length=pending.count;
        }else if(leg.peak){
          // The rejected extreme now protects the resumed internal trend.
          // Keep the original marker colour, even when its line changes side.
          pending.old.guard=leg.peak;
          leg.peak.breakBull=pending.origin.bull;
          pending.origin.breakBull=leg.peak.bull;
        }
        leg=pending.old;pending=undefined;
        leg.correction=undefined;
      }
      const up:boolean=leg.up;
      const peak:MapperPoint|undefined=leg.peak;
      if(peak){
        const c=leg.correction;
        // A non-pivot just beside the previous peak must not mask every
        // subsequent correction. Keep an unconfirmed candidate at the live
        // edge to avoid promoting a shallower pivot while it is forming.
        const crosses=beyond(i,peak);
        if((isPivot(i,!up)||(!crosses&&i+radius>=closed))&&
           (c===undefined||(up?bars[i].low<bars[c].low:bars[i].high>bars[c].high)))leg.correction=i;
        if(!crosses)continue;
      }
      if(pending&&!pending.alternating&&!beyond(i,pending.old.guard))continue;
      const correction=leg.correction;
      if(peak&&correction!==undefined&&isPivot(correction,!up)){
        leg.guard=make(correction,!up,up);
        points.push(leg.guard);
        if(pending)pending.alternating=2;
        leg.correction=undefined;
        leg.peak=undefined;
      }
      if(!isPivot(i,up))continue;
      const next=make(i,up,up);
      // Successive records without an intervening correction are one leg.
      const sharedWithSwing=outer&&rows[i].points?.some(p=>p.high===up);
      if(!sharedWithSwing&&leg.peak&&points.at(-1)===leg.peak&&leg.peak.breakIndex===undefined)points.pop();
      points.push(next);
      leg.peak=next;leg.correction=undefined;
      if(pending){
        if(pending.alternating===2)pending=undefined;
        else pending.alternating=1;
      }
    }
    return points;
  }
  const swings=scan(0,bars.length);
  function put(point:MapperPoint){
    const points=rows[point.index].points;
    if(points)points.push(point);
    else rows[point.index]={points:[point]};
  }
  for(const p of swings)put(p);
  if(opt.internal){
    const anchors=swings.filter(p=>p.high===p.bull).concat(rejected).sort((a,b)=>a.index-b.index);
    for(const [k,start] of anchors.entries()){
      const end=anchors[k+1]?.index??bars.length;
      const children=scan(start.index,end,start);
      if(children.length<2||children.every(p=>rows[p.index].points?.some(s=>s.high===p.high)||beyond(p.index,start)))continue;
      const first=children[0];
      if(first&&children[1]?.bull===first.bull&&children[1].high!==first.high){
        for(let i=children[1].index;i<end;i++){
          if(!beyond(i,first))continue;
          first.label=first.high?'LH':'HL';
          first.breakIndex=i;
          first.breakLabel='mbos';
          break;
        }
      }
      for(const child of children){
        if(rows[child.index].points?.some(p=>p.high===child.high))continue;
        put(child);
      }
    }
  }
  return rows;
}
