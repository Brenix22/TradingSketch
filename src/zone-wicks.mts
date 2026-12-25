import { getFigureClass, registerFigure, type Bounding, type Chart, type Overlay, type OverlayFigure } from 'klinecharts';

type Paint = { type: 'rect' | 'line'; shape: unknown; ink: unknown; chart: Chart; bounds: Bounding };
const name = 'analogue-zone-paint';
const shapes = { rect: getFigureClass('rect'), line: getFigureClass('line') };
const masks = new WeakMap<Chart, Path2D | null>();

registerFigure<Paint>({
  name,
  checkEventOn: () => false,
  draw(ctx,{type,shape,ink,chart,bounds}) {
    const Figure = shapes[type];
    if (!Figure) return;
    if (!masks.has(chart)) {
      // All rectangles draw synchronously on the overlay canvas, so share the visible wick path.
      masks.set(chart,makeMask(chart,bounds,ctx.getTransform()));
      queueMicrotask(() => masks.delete(chart));
    }
    ctx.save();
    const clip = masks.get(chart);
    if (clip) ctx.clip(clip,'evenodd');
    new Figure({name:type,attrs:shape,styles:ink}).draw(ctx);
    ctx.restore();
  }
});

function makeMask(chart: Chart, bounds: Bounding, transform: DOMMatrix): Path2D | null {
  const {type,bar} = chart.getStyles().candle;
  if (!type.startsWith('candle_')) return null;
  const visible = (color: string) => color !== 'transparent' && !/^#[0-9a-f]{6}00$/i.test(color);
  if (typeof bar !== 'function' && ![bar.upWickColor,bar.downWickColor,bar.noChangeWickColor].some(visible)) return null;
  const data = chart.getDataList();
  const {from,to} = chart.getVisibleRange();
  const mask = new Path2D();
  mask.rect(0,0,bounds.width,bounds.height);
  // Include every backing-canvas pixel touched by the one-CSS-pixel wick at fractional display scaling.
  const lowerPixel = (value: number, scale: number, offset: number) => (Math.floor(value*scale+offset+1e-6)-offset)/scale;
  const upperPixel = (value: number, scale: number, offset: number) => (Math.ceil(value*scale+offset-1e-6)-offset)/scale;
  for (let i = Math.max(0,from); i < Math.min(data.length,to); i++) {
    const current = data[i];
    const {open,close,high,low} = current;
    const prev = data[i-1];
    const comparison = typeof bar !== 'function' && bar.compareRule === 'previous_close' ? prev?.close ?? close : open;
    const wick = typeof bar === 'function' ? bar({ current, prev, next:data[i+1] }).wickColor
      : close > comparison ? bar.upWickColor : close < comparison ? bar.downWickColor : bar.noChangeWickColor;
    if (!visible(wick)) continue;
    const pixels = chart.convertToPixel([
      {dataIndex:i,value:high},{value:low},{value:open},{value:close}
    ],{paneId:'candle_pane'});
    if (!Array.isArray(pixels) || pixels.length !== 4) continue;
    const [{x,y:highY},{y:lowY},{y:openY},{y:closeY}] = pixels;
    if (x === undefined || x < 0 || x+1 > bounds.width || highY === undefined || lowY === undefined ||
        openY === undefined || closeY === undefined) continue;
    const top = Math.max(0,Math.min(highY,lowY)), bottom = Math.min(bounds.height,Math.max(highY,lowY));
    const upperWickEnd = Math.min(bottom,openY,closeY);
    const lowerWickStart = Math.max(top,openY,closeY);
    const left = Math.max(0,lowerPixel(x,transform.a,transform.e));
    const right = Math.min(bounds.width,upperPixel(x+1,transform.a,transform.e));
    if (upperWickEnd > top) mask.rect(left,top,right-left,upperWickEnd-top);
    if (bottom > lowerWickStart) mask.rect(left,lowerWickStart,right-left,bottom-lowerWickStart);
  }
  return mask;
}

export function keepWicksVisible(chart: Chart, bounds: Bounding, styles: Overlay['styles'], figures: OverlayFigure[]): OverlayFigure[] {
  if (typeof Path2D === 'undefined') return figures;
  const defaults = chart.getStyles().overlay;
  return figures.map(figure => {
    const { type, key, attrs, styles: ink } = figure;
    if (key || type !== 'rect' && type !== 'line') return figure;
    return { type:name, ignoreEvent:true,
      attrs:{type,shape:attrs,ink:{...defaults[type],...styles?.[type],...ink as object},chart,bounds} satisfies Paint };
  });
}
