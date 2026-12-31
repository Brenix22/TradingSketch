import {axisStroke,snap} from './pixel-coordinates.mts';
import type {IndicatorDrawParams,KLineData} from 'klinecharts';
import type {Interval} from './model.ts';
import type {Indicator} from './indicators.mts';
import {calculateRsi,rsiOptions,type RsiRow} from './rsi.ts';

export function rsiRenderer(item:Indicator,base:Interval){
  const cfg=rsiOptions(item.rsi);
  const enabled=(i:number)=>!item.view?.muted?.includes(i);
  const [high,mid,low]=cfg.levels;
  const colors=[item.color,...cfg.colors];
  const keys=['rsi','ma','upper','lower'] as const;
  const figures=keys.filter((_,i)=>i===0?enabled(0):i===1?enabled(1)&&cfg.ma!=='none':enabled(8)&&cfg.ma==='BB')
    .map(key=>({key,type:'line',title:key+' '}));
  return {
    figures,calcParams:[item.length],minValue:low,maxValue:high,precision:item.view?.digits??2,
    shouldUpdate:()=>true,
    calc:(bars:KLineData[])=>calculateRsi(bars,item.length,cfg,base),
    draw({ctx,chart,indicator,bounding,xAxis,yAxis}:IndicatorDrawParams<unknown,unknown,unknown>){
      const rows=indicator.result as RsiRow[];
      const range=chart.getVisibleRange();
      const start=Math.max(0,range.from-1),end=Math.min(rows.length,range.to+2);
      const x=(i:number)=>xAxis.convertToPixel(i);
      const y=(v:number)=>yAxis.convertToPixel(v);
      const {width,height}=bounding;
      if(!height||!width)return true;
      const m=ctx.getTransform();
      ctx.save();ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
      const pen=(i:number)=>{
        ctx.lineWidth=item.view?.widths?.[i]??1;
        ctx.strokeStyle=colors[i===5?10:i];
        ctx.setLineDash(cfg.patterns[i]==='dash'?[5,4]:cfg.patterns[i]==='dot'?[1,3]:[]);
      };
      if(enabled(5)){
        ctx.fillStyle=colors[5];ctx.fillRect(0,y(high),width,y(low)-y(high));
      }
      for(const [i,v] of [high,mid,low].entries()){
        if(!enabled(i+2))continue;
        pen(i+2);axisStroke(ctx,0,y(v),width,y(v));
      }
      function line(key:typeof keys[number],index:number){
        pen(index);ctx.beginPath();
        let connected=false;
        for(let i=start;i<end;i++){
          const v=rows[i]?.[key];
          if(v===undefined){connected=false;continue;}
          if(connected)ctx.lineTo(x(i),y(v));else ctx.moveTo(x(i),y(v));
          connected=true;
        }
        ctx.stroke();
      }
      if(cfg.ma==='BB'&&enabled(8)){
        ctx.fillStyle=colors[11];ctx.beginPath();
        for(let i=start+1;i<end;i++){
          const a=rows[i-1],b=rows[i];
          if(a?.upper===undefined||b?.upper===undefined)continue;
          ctx.moveTo(x(i-1),y(a.upper));ctx.lineTo(x(i),y(b.upper));
          ctx.lineTo(x(i),y(b.lower!));ctx.lineTo(x(i-1),y(a.lower!));ctx.closePath();
        }
        ctx.fill();line('upper',5);line('lower',5);
      }
      for(const upper of [true,false]){
        if(!enabled(upper?6:7))continue;
        const level=upper?high:low;
        const gradient=ctx.createLinearGradient(0,y(upper?100:low),0,y(upper?high:0));
        gradient.addColorStop(0,colors[upper?6:8]);gradient.addColorStop(1,colors[upper?7:9]);
        ctx.fillStyle=gradient;ctx.beginPath();
        for(let i=start+1;i<end;i++){
          const a=rows[i-1]?.rsi,b=rows[i]?.rsi;
          if(a===undefined||b===undefined)continue;
          const left=upper?a>level:a<level,right=upper?b>level:b<level;
          if(!left&&!right)continue;
          const x1=x(i-1),x2=x(i),cross=left===right?x1:x1+(x2-x1)*(level-a)/(b-a);
          ctx.moveTo(left?x1:cross,y(level));
          if(left)ctx.lineTo(x1,y(a));
          if(right)ctx.lineTo(x2,y(b));
          ctx.lineTo(right?x2:cross,y(level));ctx.closePath();
        }
        ctx.fill();
      }
      if(enabled(0))line('rsi',0);
      if(enabled(1)&&cfg.ma!=='none')line('ma',1);
      if(cfg.divergence){
        ctx.setLineDash([]);ctx.lineWidth=2;ctx.font='11px "Segoe UI"';ctx.textAlign='center';
        for(let i=start;i<rows.length;i++){
          const signal=rows[i]?.signal;
          if(!signal)continue;
          const {from,to,bull}=signal;
          if(from>end)continue;
          const edge=x(to),v=y(rows[to].rsi!);
          ctx.strokeStyle=ctx.fillStyle=bull?'#089981':'#f23645';
          ctx.beginPath();ctx.moveTo(x(from),y(rows[from].rsi!));ctx.lineTo(edge,v);ctx.stroke();
          ctx.fillText(bull?'Бычья':'Медвежья',snap(edge,m.a,m.e),snap(Math.min(height-2,Math.max(11,v+(bull?13:-5))),m.d,m.f));
        }
      }
      ctx.restore();return true;
    }
  };
}
