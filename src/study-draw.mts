import {axisStroke,snap} from './pixel-coordinates.mts';
import type {IndicatorDrawParams, KLineData} from 'klinecharts';
import type {DrawingSet} from './study-blocks.ts';
import type {compileStudy} from './study.ts';

// Drawing state belongs to this indicator instance on this particular chart.
// Store bar indices and prices, then project them again on every pan/zoom.
export function studyRenderer(program:ReturnType<typeof compileStudy>,view?:{lines?:boolean;labels?:boolean}){
  let drawings:DrawingSet|undefined;
  return {
    calc(bars:KLineData[]){
      const evaluated=program.evaluate(bars);
      drawings=evaluated.drawings;
      return evaluated.rows;
    },
    draw({ctx,xAxis,yAxis,bounding}:IndicatorDrawParams<unknown,unknown,unknown>){
      if(!drawings)return false;
      const {width,height}=bounding;
      const m=ctx.getTransform();
      ctx.save();
      ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
      if(view?.lines!==false)for(const line of drawings.lines.values()){
        const x=xAxis.convertToPixel(line.x),y=yAxis.convertToPixel(line.y);
        let end=xAxis.convertToPixel(line.end),price=yAxis.convertToPixel(line.price);
        if(line.extend&&end!==x){
          price=y+(price-y)*(width-x)/(end-x);
          end=width;
        }
        if(Math.max(x,end)<0||Math.min(x,end)>width)continue;
        ctx.setLineDash(line.style==='line.style_dashed'?[6,4]:line.style==='line.style_dotted'?[1,3]:[]);
        ctx.lineWidth=line.width;ctx.strokeStyle=line.color;
        if(!axisStroke(ctx,x,y,end,price)){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(end,price);ctx.stroke();}
      }
      ctx.textAlign='center';ctx.textBaseline='middle';
      if(view?.labels!==false)for(const tag of drawings.labels.values()){
        const x=xAxis.convertToPixel(tag.x),y=yAxis.convertToPixel(tag.y);
        if(x< -220||x>width+220||y< -40||y>height+40)continue;
        const font=tag.size==='size.small'?11:tag.size==='size.tiny'?9:tag.size==='size.large'?16:13;
        ctx.font=font+'px "Segoe UI",sans-serif';
        const textWidth=Math.min(ctx.measureText(tag.text).width,420);
        const w=textWidth+10,h=font+8,direction=tag.down?-1:1;
        const top=tag.down?y-6-h:y+6;
        ctx.fillStyle=tag.color;
        ctx.beginPath();
        ctx.roundRect(x-w/2,top,w,h,4);
        ctx.moveTo(x,y);ctx.lineTo(x-5,y+direction*7);ctx.lineTo(x+5,y+direction*7);ctx.closePath();
        ctx.fill();
        ctx.fillStyle=tag.ink;
        ctx.fillText(tag.text,snap(x,m.a,m.e),snap(top+h/2,m.d,m.f),420);
      }
      ctx.restore();
      return false;
    }
  };
}
