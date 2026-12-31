import {getFigureClass, registerFigure, utils, type RectAttrs, type RectStyle,
  type LineAttrs, type LineStyle, type TextAttrs, type TextStyle} from 'klinecharts';

import {axisStroke,grid,pixels,snap,thicknessScale,wickLeft,type Grid} from './pixel-coordinates.mts';

type Box=Partial<RectStyle>;
type Pen=Partial<LineStyle>&{lineCap?:CanvasLineCap};
type Label=Partial<TextStyle>;
const Rect=getFigureClass<RectAttrs|RectAttrs[],Box>('rect')!;
const Line=getFigureClass<LineAttrs|LineAttrs[],Pen>('line')!;
const Text=getFigureClass<TextAttrs|TextAttrs[],Label>('text')!;

registerFigure<RectAttrs|RectAttrs[],Box>({
  name:'rect',checkEventOn:utils.checkCoordinateOnRect,
  draw(ctx,attrs,styles){
    const m=grid(ctx);
    if(!m || styles.borderRadius || (styles.borderStyle==='dashed' && !styles.borderDashedValue)){
      new Rect({name:'rect',attrs,styles}).draw(ctx);
      return;
    }
    const {style='fill',color='transparent',borderColor='transparent',borderSize=1}=styles;
    const fill=style!=='stroke';
    const border=style!=='fill' && borderSize>0 && borderColor!=='transparent';
    const edge=pixels(borderSize,m.a);
    const wick=pixels(1,m.a);
    ctx.save();
    ctx.resetTransform();
    if(fill)ctx.fillStyle=color;
    if(border){
      ctx.strokeStyle=borderColor;
      ctx.lineWidth=edge;
      ctx.setLineDash(styles.borderStyle==='dashed'?(styles.borderDashedValue??[2,2]).map(n=>pixels(n,m.a)):[]);
    }
    function paint(r:RectAttrs,t:Grid){
      if(!r.width||!r.height)return;
      let left=Math.round(r.x*t.a+t.e);
      let w=Math.round((r.x+r.width)*t.a+t.e)-left;
      // KLineCharts emits a one-unit wick and an odd-width centered candle body.
      if(r.width===1){
        left=wickLeft(r.x,t);
        w=wick;
      }else if(r.width%2===1 && styles.borderSize===undefined && styles.borderColor!==undefined){
        const half=Math.max(0,Math.round((r.width*thicknessScale(t.a)-wick)/2));
        left=wickLeft(r.x+(r.width-1)/2,t)-half;
        w=2*half+wick;
      }
      const top=Math.round(r.y*t.d+t.f);
      const h=r.height===1 && styles.borderColor!==undefined?pixels(1,t.d):Math.round((r.y+r.height)*t.d+t.f)-top;
      if(fill)ctx.fillRect(left,top,w,h);
      if(border){
        if(w>2*edge && h>2*edge)ctx.strokeRect(left+edge/2,top+edge/2,w-edge,h-edge);
        else if(!fill){ctx.fillStyle=borderColor;ctx.fillRect(left,top,w,h);}
      }
    }
    if(Array.isArray(attrs))for(const r of attrs)paint(r,m);
    else paint(attrs,m);
    ctx.restore();
  }
});

registerFigure<LineAttrs|LineAttrs[],Pen>({
  name:'line',checkEventOn:utils.checkCoordinateOnLine,
  draw(ctx,attrs,styles){
    for(const a of Array.isArray(attrs)?attrs:[attrs]){
      const [p,q]=a.coordinates;
      if(a.coordinates.length===2 && (p.x===q.x||p.y===q.y)){
        ctx.lineWidth=styles.size??1;
        ctx.strokeStyle=styles.color??'currentColor';
        ctx.lineCap=styles.lineCap??'butt';
        ctx.setLineDash(styles.style==='dashed'?styles.dashedValue??[2,2]:[]);
        if(axisStroke(ctx,p.x,p.y,q.x,q.y))continue;
      }
      new Line({name:'line',attrs:a,styles}).draw(ctx);
    }
  }
});

registerFigure<TextAttrs|TextAttrs[],Label>({
  name:'text',checkEventOn:utils.checkCoordinateOnText,
  draw(ctx,attrs,styles){
    const m=grid(ctx);
    if(!m){new Text({name:'text',attrs,styles}).draw(ctx);return;}
    const {paddingLeft:l=0,paddingRight:r=0,paddingTop:t=0,paddingBottom:b=0,size=12}=styles;
    const {a:sx,d:sy,e:ox,f:oy}=m;
    function anchor(a:TextAttrs):TextAttrs{
      const width=a.width??l+utils.calcTextWidth(a.text,size,styles.weight,styles.family)+r;
      const height=a.height??t+size+b;
      const dx=a.align==='center'?width/2:a.align==='right'||a.align==='end'?width:0;
      const dy=a.baseline==='middle'?height/2:!a.baseline||a.baseline==='top'||a.baseline==='hanging'?0:height;
      return {...a,width,height,x:snap(a.x-dx+l,sx,ox)+dx-l,y:snap(a.y-dy+t,sy,oy)+dy-t};
    }
    new Text({name:'text',attrs:Array.isArray(attrs)?attrs.map(anchor):anchor(attrs),styles}).draw(ctx);
  }
});
