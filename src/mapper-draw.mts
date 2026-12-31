import {axisStroke,snap} from './pixel-coordinates.mts';
import type {IndicatorDrawParams,KLineData} from 'klinecharts';
import {shiftBucket,type Interval} from './model.ts';
import {calculateStructure,mapperOptions,type MapperOptions,type MapperPoint,type MapperRow} from './structure-mapper.ts';

export function mapperRenderer(length:number,options:MapperOptions|undefined,ownScale:boolean,interval:Interval){
  const cfg=mapperOptions(options);
  const points:MapperPoint[]=[];
  // Prefix maximum includes break lines that start left of the viewport.
  const rightEdges:number[]=[];
  const swingLocations=new Set<number>();
  const location=(p:MapperPoint)=>2*p.index+Number(p.high);
  // Structure depends only on highs, lows and the confirmation boundary.
  // Compare values even when the chart mutates a candle in place.
  let extremes=new Float64Array(0),lastClosed=-1;
  let previous:MapperRow[]=[];
  return {
    calcParams:[length],
    shouldUpdate:()=>true,
    // On the main chart the candles own the price range. A detached pane
    // needs its own range, but no visible price plots.
    figures:ownScale?['high','low'].map(key=>({key,type:'line',title:''})):[],
    calc(bars:KLineData[]){
      const last=bars.at(-1);
      const forming=last&&shiftBucket(last.timestamp,interval)>Date.now();
      const closed=bars.length-(forming?1:0);
      if(lastClosed===closed&&previous.length===bars.length){
        let i=0;
        while(i<bars.length&&extremes[i*2]===bars[i].high&&extremes[i*2+1]===bars[i].low)i++;
        if(i===bars.length)return previous;
      }
      const rows=calculateStructure(bars,length,cfg,closed);
      if(extremes.length<bars.length*2||extremes.length>bars.length*4)
        extremes=new Float64Array(bars.length*2+256);
      points.length=0;
      rightEdges.length=0;
      swingLocations.clear();
      for(let i=0;i<rows.length;i++){
        extremes[i*2]=bars[i].high;
        extremes[i*2+1]=bars[i].low;
        const marks=rows[i].points;
        if(!marks)continue;
        for(const p of marks){
          if(!p.inner)swingLocations.add(location(p));
          points.push(p);
          rightEdges.push(Math.max(rightEdges.at(-1)??0,p.breakIndex??i));
        }
      }
      lastClosed=closed;
      previous=ownScale?bars.map((b,i)=>({high:b.high,low:b.low,points:rows[i].points})):rows;
      return previous;
    },
    draw({ctx,xAxis,yAxis,bounding}:IndicatorDrawParams<unknown,unknown,unknown>){
      const {width,height}=bounding;
      if(!width||!height||!points.length)return true;
      const m=ctx.getTransform();
      ctx.save();
      ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
      ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.lineWidth=1;
      const dash=cfg.breaks==='dot'?[1,2]:cfg.breaks==='dash'?[5,4]:[];
      const padding=2*Math.max(cfg.swingSize,cfg.innerSize);
      const from=xAxis.convertFromPixel(-padding)-1;
      const to=xAxis.convertFromPixel(width+padding)+1;
      let lo=0,hi=points.length;
      while(lo<hi){
        const mid=Math.floor((lo+hi)/2);
        if(rightEdges[mid]<from)lo=mid+1;
        else hi=mid;
      }
      for(let i=lo;i<points.length;i++){
        const p=points[i];
        if(p.index>to)break;
        if((p.breakIndex??p.index)<from)continue;
        const x=xAxis.convertToPixel(p.index),y=yAxis.convertToPixel(p.value);
        const size=p.inner?cfg.innerSize:cfg.swingSize;
        if(x>width+size*2||y< -size*2||y>height+size*2)continue;
        const color=cfg.colors[(p.inner?2:0)+(p.bull?0:1)];
        ctx.fillStyle=ctx.strokeStyle=color;
        ctx.font=size+'px "Segoe UI",sans-serif';
        const direction=p.high?-1:1;
        if(cfg.lines&&cfg.breaks!=='none'&&p.breakIndex!==undefined){
          const end=xAxis.convertToPixel(p.breakIndex-1);
          if(end>0&&end>x){
            if(p.breakBull!==undefined)ctx.strokeStyle=ctx.fillStyle=cfg.colors[p.breakBull?2:3];
            const level=Math.floor(y)+.5;
            ctx.setLineDash(dash);
            axisStroke(ctx,x,y,end,y);
            ctx.setLineDash([]);
            const tip=Math.min(3,(end-x)/2);
            ctx.beginPath();ctx.moveTo(end-tip,level-tip);ctx.lineTo(end,level);
            ctx.lineTo(end-tip,level+tip);ctx.stroke();
            if(cfg.labels&&p.breakLabel)
              ctx.fillText(p.breakLabel,snap((x+end)/2,m.a,m.e),snap(level+direction*(size/2+3),m.d,m.f));
            ctx.fillStyle=ctx.strokeStyle=color;
          }
        }
        if(!cfg.marks||x< -size*2)continue;
        const radius=p.inner?cfg.size*.75:cfg.size;
        const shared=p.inner&&swingLocations.has(location(p));
        if(!shared&&cfg.marker==='circle'){
          ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fill();
        }else if(!shared&&cfg.marker==='triangle'){
          ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x-radius,y+direction*radius*2);
          ctx.lineTo(x+radius,y+direction*radius*2);ctx.closePath();ctx.fill();
        }
        if(!p.label)continue;
        const badge=cfg.abbreviations==='badge';
        const offset=shared?cfg.swingSize+(badge?9:4):0;
        const baseline=y+direction*(radius+size*.95+offset+(badge?3:0));
        if(badge){
          const w=ctx.measureText(p.label).width+8;
          ctx.beginPath();ctx.roundRect(x-w/2,baseline-size/2-2,w,size+4,3);ctx.fill();
          ctx.fillStyle='#fff';
        }
        ctx.fillText(p.label,snap(x,m.a,m.e),snap(baseline,m.d,m.f));
      }
      ctx.restore();
      return true;
    }
  };
}
