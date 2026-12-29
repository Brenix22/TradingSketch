import type { AddedDrawing } from './drawing-catalog.ts';
import type { Anchor, Bar, DrawingStyle } from './model.ts';
import { appLocale, translate, wording } from './i18n.ts';
import { initialFib, isFib } from './drawing-settings.ts';

type Point = { x: number; y: number };
type Bounds = { width: number; height: number };
type Figure = {
  key?: string;
  type: 'line' | 'rect' | 'polygon' | 'text';
  attrs: unknown;
  styles?: unknown;
  ignoreEvent?: boolean;
};

const line = (...coordinates: Point[]): Figure => ({ type: 'line', attrs: { coordinates } });
const polygon = (...coordinates: Point[]): Figure => ({ type: 'polygon', attrs: { coordinates } });
const label = (text: string, p: Point): Figure =>
  ({ type: 'text', attrs: { text, x: p.x + 5, y: p.y - 6, baseline: 'bottom' }, ignoreEvent: true });
const add = (a: Point, b: Point, scale = 1): Point => ({ x: a.x + b.x * scale, y: a.y + b.y * scale });
const displacement = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y });
const interpolate = (a: Point, b: Point, t: number) => add(a, displacement(a, b), t);
const samples = (count: number, at: (t: number) => Point) =>
  Array.from({ length: count + 1 }, (_, index) => at(index / count));
const hLine = (a: Point, b: Point) => line(a, { x: b.x, y: a.y });
const verticalAt = (x: number, bounds: Bounds) => line({ x, y: 0 }, { x, y: bounds.height });
const num = new Intl.NumberFormat(appLocale, { maximumFractionDigits: 8 });

export type DrawingSeries = {
  bars: readonly (Omit<Bar,'volume'> & { volume?: number })[];
  pixel(point: Anchor): Point | undefined;
};

const seriesKinds = new Set<AddedDrawing>(['regressionTrend','barsPattern','anchoredVwap','fixedVolume','anchoredVolume','ghostFeed']);
export const drawingUsesSeries = (kind: AddedDrawing) => seriesKinds.has(kind);

function anchoredRows(series: DrawingSeries, anchors: readonly Anchor[], fixed: boolean) {
  const [a,b] = anchors;
  if (!a || (fixed && !b)) return [];
  const start = fixed ? Math.min(a.timestamp,b.timestamp) : a.timestamp;
  const end = fixed ? Math.max(a.timestamp,b.timestamp) : Infinity;
  return series.bars.filter(row=>row.timestamp>=start && row.timestamp<=end);
}

function dataFigures(kind: AddedDrawing, points: readonly Point[], anchors: readonly Anchor[], bounds: Bounds,
  series: DrawingSeries, showLabels: boolean): Figure[] {
  if (kind === 'ghostFeed') {
    const [a,b] = anchors;
    if (!a || !b || a.timestamp===b.timestamp) return [];
    const recent = series.bars.filter(row=>row.timestamp<=Math.min(a.timestamp,b.timestamp)).slice(-20);
    const spacing = series.bars.length > 1 ? series.bars.at(-1)!.timestamp-series.bars.at(-2)!.timestamp : 0;
    const count = Math.max(2,Math.min(96,Math.round(Math.abs(b.timestamp-a.timestamp)/Math.max(1,spacing))));
    const wick = recent.reduce((acc,row)=>acc+row.high-row.low-Math.abs(row.close-row.open),0)/Math.max(1,recent.length)/2;
    const size = Math.max(2,Math.min(12,Math.abs(points[1].x-points[0].x)/(count+1)*.7));
    const figures: Figure[] = [];
    for (let i=1;i<=count;i++) {
      const progress=i/count, prior=(i-1)/count;
      const at = (fraction:number) => a.value+(b.value-a.value)*fraction;
      const x = interpolate(points[0],points[1],progress).x;
      if (x < -size || x > bounds.width+size) continue;
      const pixel = (value:number) => series.pixel({timestamp:a.timestamp,value})?.y;
      const close=at(progress),open=at(prior),upper=Math.max(open,close),lower=Math.min(open,close);
      const [top,bottom,high,low]=[upper,lower,upper+wick,lower-wick].map(pixel);
      if (top===undefined || bottom===undefined || high===undefined || low===undefined) continue;
      figures.push(line({x,y:high},{x,y:low}),{type:'rect',attrs:{x:x-size/2,y:top,width:size,height:Math.max(1,bottom-top)}});
    }
    if (showLabels) figures.push(label(wording('Сценарий цены','Price scenario'),points[1]));
    return figures;
  }
  const fixed = !['anchoredVwap','anchoredVolume'].includes(kind);
  const rows = anchoredRows(series,anchors,fixed);
  if (!rows.length) return [];
  if (kind === 'anchoredVwap') {
    let value = 0, volume = 0;
    const trace: Point[] = [];
    for (const [index,row] of rows.entries()) {
      value += (row.high+row.low+row.close)/3 * (row.volume ?? 0);
      volume += row.volume ?? 0;
      if (volume <= 0 || (index !== rows.length-1 && index % Math.ceil(rows.length/1800))) continue;
      const point = series.pixel({timestamp:row.timestamp,value:value/volume});
      if (point) trace.push(point);
    }
    return trace.length >= 2 ? [line(...trace)] : [];
  }
  if (kind === 'regressionTrend') {
    const count = rows.length;
    if (count < 2) return [];
    const center = (count-1)/2;
    const mean = rows.reduce((sum,row)=>sum+row.close,0)/count;
    const slope = rows.reduce((sum,row,index)=>sum+(index-center)*(row.close-mean),0) /
      (count*(count*count-1)/12);
    const deviation = Math.sqrt(rows.reduce((sum,row,index)=>sum+(row.close-mean-slope*(index-center))**2,0)/count);
    return [-2,0,2].flatMap(multiplier=>{
      const a = series.pixel({timestamp:rows[0].timestamp,value:mean-slope*center+multiplier*deviation});
      const b = series.pixel({timestamp:rows[count-1].timestamp,value:mean+slope*center+multiplier*deviation});
      return a && b ? [line(a,b)] : [];
    });
  }
  if (kind === 'barsPattern') {
    if (!points[2] || !anchors[2]) return [];
    const original = series.pixel({timestamp:rows[0].timestamp,value:rows[0].close});
    if (!original) return [];
    const xShift = points[2].x - original.x, valueShift = anchors[2].value - rows[0].close;
    const figures: Figure[] = [];
    const firstVisible = Math.min(points[0].x,points[1].x);
    const barWidth = Math.max(1,Math.min(10,Math.abs(points[1].x-points[0].x)/Math.max(1,rows.length-1)*.65));
    for (const row of rows) {
      const pixel = (value:number) => series.pixel({timestamp:row.timestamp,value:value+valueShift});
      const high = pixel(row.high), low = pixel(row.low), open = pixel(row.open), close = pixel(row.close);
      if (!high || !low || !open || !close || high.x < firstVisible - barWidth) continue;
      const x = high.x+xShift;
      if (x < -barWidth || x > bounds.width+barWidth) continue;
      figures.push(line({x,y:high.y},{x,y:low.y}),{
        type:'rect',attrs:{x:x-barWidth/2,y:Math.min(open.y,close.y),width:barWidth,height:Math.max(1,Math.abs(close.y-open.y))}
      });
    }
    return figures;
  }
  // OHLCV does not include trade-level volume. Distribute each candle's
  // volume evenly over the part of its high/low range that overlaps each bin.
  const low = rows.reduce((value,row)=>Math.min(value,row.low),Infinity);
  const high = rows.reduce((value,row)=>Math.max(value,row.high),-Infinity);
  const step = (high-low)/24;
  if (!Number.isFinite(step) || step <= 0) return [];
  const bins: number[] = Array(24).fill(0);
  for (const row of rows) {
    if (!row.volume) continue;
    if (row.high === row.low) {
      bins[Math.min(23,Math.max(0,Math.floor((row.close-low)/step)))] += row.volume;
      continue;
    }
    for (let index=0; index<bins.length; index++) {
      const overlap = Math.min(row.high,low+(index+1)*step)-Math.max(row.low,low+index*step);
      bins[index] += Math.max(0,overlap)/(row.high-row.low)*row.volume;
    }
  }
  const peak = Math.max(...bins);
  if (peak <= 0) return [];
  const x = kind === 'fixedVolume' ? Math.min(points[0].x,points[1].x) : points[0].x;
  const width = Math.min(bounds.width*.24,kind==='fixedVolume' ? Math.abs(points[1].x-points[0].x) : 180);
  const price = (value:number) => series.pixel({timestamp:rows[0].timestamp,value})?.y;
  const figures = bins.flatMap((volume,index):Figure[]=>{
    const y = price(low+(index+1)*step), bottom = price(low+index*step);
    return y === undefined || bottom === undefined || volume <= 0 ? [] : [{
      type:'rect',attrs:{x,y,width:volume/peak*width,height:Math.max(1,bottom-y)},
      styles:volume===peak ? {borderSize:2} : undefined
    }];
  });
  const top = price(high);
  if (showLabels && top !== undefined) figures.push(label(translate('Оценка объёма по свечам'),{x,y:top}));
  return figures;
}

function extend(a: Point, b: Point, bounds: Bounds): Point {
  const { x, y } = displacement(a, b);
  const edge = (value: number, origin: number, max: number) => value > 0 ? (max - origin) / value : value < 0 ? -origin / value : Infinity;
  const time = Math.min(edge(x, a.x, bounds.width), edge(y, a.y, bounds.height));
  return Number.isFinite(time) ? add(a, { x, y }, Math.max(1, time)) : b;
}

function duration(milliseconds: number): string {
  const minutes = Math.floor(Math.abs(milliseconds) / 60000);
  const parts = [[Math.floor(minutes / 1440),wording('д','d')], [Math.floor(minutes / 60) % 24,wording('ч','h')],
    [minutes % 60,wording('м','min')]];
  return parts.filter(([n]) => n).map(part => part.join(' ')).join(' ') || wording('0 м','0 min');
}

function change(anchors: readonly Anchor[]): string {
  const [a, b] = anchors;
  if (!a || !b) return '';
  const delta = b.value - a.value;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${num.format(delta)}${a.value ? ` (${sign}${num.format(delta / Math.abs(a.value) * 100)}%)` : ''}`;
}

function pattern(points: readonly Point[], labels: readonly string[], showLabels: boolean): Figure[] {
  if (points.length < 2) return [];
  return [line(...points), ...(!showLabels ? [] :
    points.slice(0, labels.length).flatMap((point, index) => labels[index] ? [label(labels[index], point)] : []))];
}

export function extraDrawingFigures(kind: AddedDrawing, points: readonly Point[], bounds: Bounds,
  style?: DrawingStyle, anchors: readonly Anchor[] = [], series?: DrawingSeries): Figure[] {
  const [a, b, c, d] = points;
  if (!a) return [];
  const showLabels = style?.labels !== false;
  const fib = isFib(kind) ? style?.fib ?? initialFib(kind) : undefined;
  const fibLevels = fib?.levels.filter(item=>item.enabled) ?? [];
  const levelText = (ratio:number) => num.format(fib?.percent ? ratio*100 : ratio)+(fib?.percent ? '%' : '');
  const levelLine = (color:string|undefined,points:Point[]) => ({...line(...points),...(color ? {styles:{color}} : {})});
  if (drawingUsesSeries(kind)) {
    if (kind !== 'anchoredVwap' && kind !== 'anchoredVolume' && !b) return [];
    const figures = series && dataFigures(kind,points,anchors,bounds,series,showLabels);
    return figures?.length ? figures : b ? [line(a,b)] : [];
  }
  switch (kind) {
    case 'arrowLeft': case 'arrowRight':
    case 'arrowUp': case 'arrowDown': {
      const direction = kind === 'arrowUp' ? 1 : -1;
      const shape = [[0,0],[8,9],[4,9],[4,17],[-4,17],[-4,9],[-8,9]]
        .map(([x,y]) => kind==='arrowLeft'||kind==='arrowRight'
          ? {x:a.x+(kind==='arrowLeft'?y:-y),y:a.y+x}
          : { x: a.x + x, y: a.y + y * direction });
      return [polygon(...shape)];
    }
    case 'flagMarker': return [line(a, add(a,{x:0,y:-22}), add(a,{x:16,y:-22}), add(a,{x:12,y:-17}),
      add(a,{x:16,y:-12}), add(a,{x:0,y:-12}))];
    case 'signpost': return [line(a,add(a,{x:0,y:-24})),polygon(add(a,{x:-9,y:-20}),add(a,{x:6,y:-20}),
      add(a,{x:11,y:-15}),add(a,{x:6,y:-10}),add(a,{x:-9,y:-10}))];
    case 'pin': return [polygon(a,add(a,{x:-7,y:-12}),add(a,{x:-5,y:-19}),add(a,{x:0,y:-21}),
      add(a,{x:5,y:-19}),add(a,{x:7,y:-12}))];
    case 'chartPublication': return [polygon(a,add(a,{x:0,y:-19}),add(a,{x:22,y:-19}),add(a,{x:22,y:-4}),add(a,{x:8,y:-4}))];
    case 'annotation': case 'comment':
      return [polygon(a,add(a,{x:0,y:-20}),add(a,{x:25,y:-20}),add(a,{x:25,y:-5}),add(a,{x:8,y:-5}))];
    case 'priceLabel': {
      const text = anchors[0] ? num.format(anchors[0].value) : '';
      return [line(a, add(a,{x:8,y:-8})), ...(showLabels && text ? [label(text, add(a,{x:4,y:0}))] : [])];
    }
  }
  if (!b) return [];
  const aToB = displacement(a,b);
  const ab = Math.hypot(aToB.x,aToB.y);
  const preview = [line(a,b)];
  switch (kind) {
    case 'chartImage': return [{type:'rect',attrs:{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)}}];
    case 'ray': return [line(a,extend(a,b,bounds))];
    case 'extendedLine': return [line(extend(b,a,bounds),extend(a,b,bounds))];
    case 'infoLine': {
      const text = [change(anchors), anchors[1] && duration(anchors[1].timestamp - anchors[0].timestamp)].filter(Boolean).join(' · ');
      return showLabels && text ? [...preview, label(text, interpolate(a,b,.5))] : preview;
    }
    case 'trendAngle': {
      const angle = Math.atan2(-aToB.y,aToB.x);
      const radius = Math.min(ab / 3, 25);
      return [...preview, line(a,add(a,{x:radius*1.6,y:0})),
        line(...samples(16,t=>add(a,{x:radius*Math.cos(angle*t),y:-radius*Math.sin(angle*t)}))),
        ...(showLabels ? [label(num.format(angle * 180 / Math.PI) + '°',add(a,{x:radius,y:0}))] : [])];
    }
    case 'disjointChannel': return c ? [polygon(a,b,add(c,aToB),c)] : preview;
    case 'flatChannel': return c ? [polygon(a,b,{x:b.x,y:c.y},{x:a.x,y:c.y})] : preview;
    case 'fibTimeZone': case 'trendFibTime': {
      const origin = kind === 'fibTimeZone' ? a : c;
      if (!origin || !aToB.x) return preview;
      return [...(fib?.guide ? preview : []),...fibLevels.flatMap(({ratio,color}) => {
        const x = origin.x + aToB.x * ratio*(fib?.reverse ? -1 : 1);
        return x < 0 || x > bounds.width ? [] :
          [levelLine(color,[{x,y:0},{x,y:bounds.height}]), ...(showLabels ? [label(levelText(ratio),{x,y:22})] : [])];
      })];
    }
    case 'gannBox': case 'gannSquare': case 'gannSquareFixed': {
      const second = kind !== 'gannSquareFixed' ? b : add(a,{
        x:(Math.sign(aToB.x)||1)*ab/Math.SQRT2,y:(Math.sign(aToB.y)||-1)*ab/Math.SQRT2
      });
      const corners = [a,{x:second.x,y:a.y},second,{x:a.x,y:second.y}];
      return [polygon(...corners), line(a,second), line(corners[1],corners[3]),
        ...[.25,.5,.75].flatMap(t => [
          hLine(interpolate(a,corners[3],t),second),
          line(interpolate(a,corners[1],t),interpolate(corners[3],second,t))
        ])];
    }
    case 'gannFan': case 'fibFan': {
      const levels = kind === 'gannFan' ? [1/8,1/4,1/3,1/2,1,2,3,4,8].map(ratio=>({ratio,color:undefined})) : fibLevels;
      return [...(fib?.guide ? preview : []),...levels.flatMap(({ratio,color})=>{
        const target = add(a,{x:aToB.x,y:aToB.y*ratio*(fib?.reverse ? -1 : 1)});
        return [levelLine(color,[a,extend(a,target,bounds)]),...(showLabels ? [label(levelText(ratio),target)] : [])];
      })];
    }
    case 'fibCircles': case 'fibArcs': {
      const start = kind === 'fibCircles' ? 0 : Math.atan2(aToB.y,aToB.x)-Math.PI/2+(fib?.reverse ? Math.PI : 0);
      const sweep = kind === 'fibCircles' ? 2*Math.PI : Math.PI;
      return [...(fib?.guide ? preview : []),...fibLevels.map(({ratio,color})=>levelLine(color,samples(52,t=>{
        const angle = start+t*sweep;
        return add(a,{x:Math.cos(angle)*ab*ratio,y:Math.sin(angle)*ab*ratio});
      })))];
    }
    case 'fibSpiral': {
      const angle = Math.atan2(aToB.y,aToB.x);
      const radiusLimit = Math.hypot(bounds.width,bounds.height)*3;
      return [line(...samples(144,t=>{
        const step = t*5-3;
        const radius = Math.min(radiusLimit,ab*1.61803398875**step);
        const theta = angle + step*Math.PI/2;
        return add(a,{x:radius*Math.cos(theta),y:radius*Math.sin(theta)});
      }))];
    }
    case 'fibWedge': case 'sector': {
      if (!c) return preview;
      const start = Math.atan2(aToB.y,aToB.x), finish = Math.atan2(c.y-a.y,c.x-a.x);
      const turn = Math.atan2(Math.sin(finish-start),Math.cos(finish-start))*(fib?.reverse ? -1 : 1);
      const arcAt = (ratio:number) => samples(48,t=>add(a,{x:ab*ratio*Math.cos(start+t*turn),y:ab*ratio*Math.sin(start+t*turn)}));
      return kind === 'sector' ? [polygon(a,...arcAt(1))] : [
        line(a,b),line(a,arcAt(1)[48]),...fibLevels.map(({ratio,color})=>levelLine(color,arcAt(ratio)))
      ];
    }
    case 'pitchfork': case 'schiffPitchfork': case 'modifiedSchiff': case 'insidePitchfork': case 'pitchfan': {
      if (!c) return preview;
      const center = interpolate(b,c,.5);
      if (kind === 'pitchfan') return [line(b,c), ...[0,.25,.5,.75,1].map(t=>line(a,extend(a,interpolate(b,c,t),bounds)))];
      const start = kind === 'schiffPitchfork' ? {x:a.x,y:(a.y+b.y)/2} :
        kind === 'modifiedSchiff' ? interpolate(a,b,.5) : a;
      const outer = kind === 'insidePitchfork' ? [interpolate(b,center,.5),interpolate(c,center,.5)] : [b,c];
      const direction = displacement(start,center);
      return [line(b,c), ...[start,...outer].map(point=>line(point,extend(point,add(point,direction),bounds)))];
    }
    case 'abcdPattern': return pattern(points,['A','B','C','D'],showLabels);
    case 'xabcdPattern': return pattern(points,['X','A','B','C','D'],showLabels);
    case 'cypher': return pattern(points,['X','A','B','C','D'],showLabels);
    case 'threeDrives': return pattern(points,['0','1','A','2','C','3'],showLabels);
    case 'trianglePattern': return pattern(points,['A','B','C','D','E'],showLabels);
    case 'headShoulders': {
      const result:Figure[]=[];
      const color=style?.stroke??'#089981';
      for(const i of [1,3,5]){
        if(points[i+1])result.push({...polygon(points[i-1],points[i],points[i+1]),styles:{style:'fill',color:color+'26'}});
      }
      result.push(line(...points));
      if(showLabels)for(const [i,name] of [[1,wording('Левое плечо','Left shoulder')],[3,wording('Голова','Head')],[5,wording('Правое плечо','Right shoulder')]] as const){
        const p=points[i];
        if(p)result.push({type:'text',attrs:{text:name,x:p.x,y:p.y-8,align:'center',baseline:'bottom'},styles:{style:'fill',backgroundColor:color,color:'#ffffff',borderRadius:3,size:11},ignoreEvent:true});
      }
      return result;
    }
    case 'elliottImpulse': return pattern(points,['0','1','2','3','4','5'],showLabels);
    case 'elliottCorrection': return pattern(points,['0','A','B','C'],showLabels);
    case 'elliottTriangle': return pattern(points,['0','A','B','C','D','E'],showLabels);
    case 'elliottDouble': return pattern(points,['0','W','X','Y'],showLabels);
    case 'elliottTriple': return pattern(points,['0','W','X','Y','X','Z'],showLabels);
    case 'cyclicLines': case 'timeCycles': {
      const period = Math.abs(b.x-a.x);
      if (period < 4) return preview;
      const offset = ((a.x % period) + period) % period;
      return Array.from({length:Math.min(500,Math.max(0,1+Math.floor((bounds.width-offset)/period)))},(_,i)=>{
        const x = offset+i*period;
        return kind === 'cyclicLines' ? verticalAt(x,bounds) : line(...samples(20,t=>({
          x:x+t*period,y:a.y-Math.sin(t*Math.PI)*Math.min(period*.5,bounds.height)
        })));
      });
    }
    case 'sineLine': {
      if (!c || Math.abs(aToB.x) < 4) return preview;
      const frequency = 2 * Math.PI / Math.abs(aToB.x);
      const end = Math.min(bounds.width, Math.max(a.x,b.x,c.x));
      const start = Math.max(0,Math.min(a.x,b.x,c.x));
      return [line(...samples(Math.min(512,Math.max(16,Math.ceil((end-start)/3))),t=>{
        const x = start + (end-start)*t;
        return { x, y: a.y + (c.y-a.y)*Math.sin((x-a.x)*frequency) };
      }))];
    }
    case 'priceRange': case 'dateRange': case 'datePriceRange': {
      const text = [];
      if (kind !== 'dateRange') text.push(change(anchors));
      if (kind !== 'priceRange' && anchors[1]) text.push(duration(anchors[1].timestamp-anchors[0].timestamp));
      const box = polygon(a,{x:b.x,y:a.y},b,{x:a.x,y:b.y});
      return [box, ...(showLabels && text.some(Boolean) ?
        [label(text.filter(Boolean).join(' · '),{x:Math.min(a.x,b.x),y:Math.min(a.y,b.y)})] : [])];
    }
    case 'triangle': return c ? [polygon(a,b,c)] : preview;
    case 'polyline': return [line(...points)];
    case 'brush': case 'highlighter': return [{...line(...points),styles:{lineCap:'round',lineJoin:'round'}}];
    case 'callout': case 'priceNote': return [line(a,b),...(kind === 'priceNote' && showLabels && anchors[0] ?
      [label(num.format(anchors[0].value),a)] : [])];
    case 'forecast': return [line(a,b),line(b,{x:b.x,y:a.y},a),...(showLabels && anchors[1] ?
      [label(change(anchors),b)] : [])];
    case 'arrowMarker': {
      if (ab < 1) return [];
      const normal = {x:-aToB.y/ab,y:aToB.x/ab};
      const base=interpolate(b,a,.2), w=ab*.1;
      return [polygon(a,add(base,normal,w*.58),add(base,normal,w),b,add(base,normal,-w),add(base,normal,-w*.58))];
    }
    case 'ellipse': case 'circle': {
      const center = kind === 'circle' ? a : interpolate(a,b,.5);
      const rx = kind === 'circle' ? ab : Math.abs(aToB.x)/2;
      const ry = kind === 'circle' ? ab : Math.abs(aToB.y)/2;
      return [polygon(...samples(48,t=>add(center,{x:rx*Math.cos(t*2*Math.PI),y:ry*Math.sin(t*2*Math.PI)})).slice(0,-1))];
    }
    case 'rotatedRectangle': {
      if (!c || !ab) return preview;
      const normal = {x:-aToB.y/ab,y:aToB.x/ab};
      const height = (c.x-a.x)*normal.x + (c.y-a.y)*normal.y;
      return [polygon(a,b,add(b,normal,height),add(a,normal,height))];
    }
    case 'bezierCurve': return c ? [line(...samples(40,t=>interpolate(interpolate(a,c,t),interpolate(c,b,t),t)))] : preview;
    case 'arc': {
      if (!c) return preview;
      const cross = 2*(a.x*(c.y-b.y)+c.x*(b.y-a.y)+b.x*(a.y-c.y));
      if (Math.abs(cross)<1e-5) return [line(a,c,b)];
      const sq = (p:Point) => p.x*p.x+p.y*p.y;
      const center = {
        x:(sq(a)*(c.y-b.y)+sq(c)*(b.y-a.y)+sq(b)*(a.y-c.y))/cross,
        y:(sq(a)*(b.x-c.x)+sq(c)*(a.x-b.x)+sq(b)*(c.x-a.x))/cross
      };
      const angle = (p:Point) => Math.atan2(p.y-center.y,p.x-center.x);
      const circle = Math.PI*2;
      const normalize = (value:number) => (value+circle)%circle;
      const from = angle(a), to = normalize(angle(b)-from), mid = normalize(angle(c)-from);
      const sweep = mid <= to ? to : to-circle;
      const radius = Math.hypot(a.x-center.x,a.y-center.y);
      return [line(...samples(64,t=>add(center,{x:radius*Math.cos(from+t*sweep),y:radius*Math.sin(from+t*sweep)})))];
    }
    case 'doubleCurve': {
      if (!d) return c ? [line(a,c,b)] : preview;
      return [line(...samples(48,t=>{
        const first = interpolate(a,c,t), second = interpolate(c,d,t), last = interpolate(d,b,t);
        return interpolate(interpolate(first,second,t),interpolate(second,last,t),t);
      }))];
    }
  }
  return [];
}
