type Ctx = CanvasRenderingContext2D;
export type Grid = Pick<DOMMatrix,'a'|'d'|'e'|'f'>;

// Use the actual backing size (including device-pixel-content-box rounding).
// Do not cache across frames, panes, screenshots or monitor changes.
export const snap = (value:number, scale:number, origin:number) =>
  (Math.round(value*scale+origin)-origin)/scale;
// An odd canvas width at 150% can yield 1.4996 or 1.5004. Stabilize
// thickness only. Positions must still use the exact transform.
export const thicknessScale=(scale:number)=>Math.round(scale*100)/100;
export const pixels = (size:number, scale:number) => Math.max(1,Math.round(size*thicknessScale(scale)));
export function wickLeft(x:number, m:Grid) {
  return Math.round((x+.5)*m.a+m.e-pixels(1,m.a)/2);
}
export function wickSpan(x:number, m:Grid) {
  const start=wickLeft(x,m);
  return [(start-m.e)/m.a,(start+pixels(1,m.a)-m.e)/m.a];
}
export function grid(ctx:Ctx) {
  const m=ctx.getTransform();
  return m.a>0 && m.d>0 && !m.b && !m.c ? m : null;
}

// Only quantize the painted stroke. Keep the logical coordinates for hit testing.
export function axisStroke(ctx:Ctx,x:number,y:number,end:number,price:number) {
  const m=grid(ctx);
  if(!m || (x!==end && y!==price))return false;
  const vertical=x===end;
  const size=pixels(ctx.lineWidth,vertical?m.a:m.d);
  const dashScale=vertical?m.d:m.a;
  const dash=ctx.getLineDash();
  const align=(v:number)=>Math.round(v-size/2)+size/2;
  ctx.save();
  ctx.resetTransform();
  ctx.lineWidth=size;
  if(dash.length)ctx.setLineDash(dash.map(v=>v===0?0:pixels(v,dashScale)));
  ctx.lineDashOffset*=dashScale;
  ctx.beginPath();
  if(vertical){
    const column=align(x*m.a+m.e);
    ctx.moveTo(column,Math.round(y*m.d+m.f));
    ctx.lineTo(column,Math.round(price*m.d+m.f));
  }else{
    const row=align(y*m.d+m.f);
    ctx.moveTo(Math.round(x*m.a+m.e),row);
    ctx.lineTo(Math.round(end*m.a+m.e),row);
  }
  ctx.stroke();
  ctx.restore();
  return true;
}
