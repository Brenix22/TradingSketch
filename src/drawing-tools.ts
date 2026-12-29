import {
  DRAWING_ANCHORS, TOOLS, type Anchor, type DrawingKind, type DrawingStyle, type PositionKind, type PositionSettings
} from './model.ts';
import { calculatePosition, DEFAULT_POSITION_STYLE, isPositionKind, type PositionMark, type PositionSpec } from './position.ts';
import { initialExtent, initialFib, noteSettings, noteStyle, zoneSettings } from './drawing-settings.ts';
import { addedDrawings, drawingGroups, isAddedDrawing, type AddedDrawing, type DrawingGroup } from './drawing-catalog.ts';
import { extraDrawingFigures, type DrawingSeries } from './drawing-geometry.ts';
import { translate, wording, appLocale } from './i18n.ts';

const symbols: Record<Exclude<DrawingKind, AddedDrawing>, { label: string; glyph: string; filled?: boolean }> = {
  fibRetracement: { label: 'Коррекция по Фибоначчи', glyph: '≡' },
  fibExtension: { label: 'Расширение по Фибоначчи на основе тренда', glyph: '☷' },
  horizontalRay: { label: 'Горизонтальный луч', glyph: '⊸' },
  level: { label: 'Горизонтальная линия', glyph: '─' },
  parallelChannel: { label: 'Параллельный канал', glyph: '⫽', filled: true },
  zone: { label: 'Прямоугольник', glyph: '▱', filled: true },
  verticalLine: { label: 'Вертикальная линия', glyph: '│' },
  crossLine: { label: 'Перекрестие', glyph: '┼' },
  fibChannel: { label: 'Канал Фибоначчи', glyph: '⩛', filled: true },
  path: { label: 'Кривая', glyph: '⌁' },
  marker: { label: 'Маркер', glyph: '∿' },
  arrow: { label: 'Стрелка', glyph: '↗' },
  trend: { label: 'Линия тренда', glyph: '╱' },
  longPosition: { label: 'Длинная позиция', glyph: '⇧', filled: true },
  shortPosition: { label: 'Короткая позиция', glyph: '⇩', filled: true },
  note: { label: 'Текст', glyph: 'T' }
};

function existingGroup(kind: keyof typeof symbols): DrawingGroup {
  if (kind.startsWith('fib')) return 'fib';
  if (isPositionKind(kind)) return 'measure';
  if (kind === 'note') return 'notes';
  if (['path','marker','arrow','zone'].includes(kind)) return 'shapes';
  return 'lines';
}

export const DRAWING_TOOLS = (Object.keys(drawingGroups) as DrawingGroup[]).flatMap(group => TOOLS.flatMap(id => {
  const tool = isAddedDrawing(id)
    ? { label: wording(addedDrawings[id][1],addedDrawings[id][2]), glyph: '·', group: addedDrawings[id][3], filled: false }
    : { ...symbols[id], label:translate(symbols[id].label), group: existingGroup(id) };
  return tool.group === group ? [{ id, anchors: DRAWING_ANCHORS[id], ...tool }] : [];
}));
export const FAVORITE_TOOLS: readonly DrawingKind[] = TOOLS.filter(id => id !== 'note' && !isPositionKind(id));

type Point = { x: number; y: number };
type Bounds = { width: number; height: number };
type Figure = {
  key?: string;
  type: 'line' | 'rect' | 'polygon' | 'text';
  attrs: unknown;
  styles?: unknown;
  ignoreEvent?: boolean;
};
export type PositionFigureOptions = {
  anchors: readonly Anchor[];
  settings: PositionSettings;
  spec: PositionSpec;
  style?: Partial<DrawingStyle>;
  progress?: { entryX: number; pixel: Point; value: number; state: PositionMark['state'] };
  measureLabel?: (text: string, size: number) => number;
  showDetails?: boolean;
};

const line = (...coordinates: Point[]): Figure => ({ type: 'line', attrs: { coordinates } });
function arrowhead(from: Point, tip: Point): Figure {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const wing = (offset: number): Point => ({
    x: tip.x - Math.cos(angle + offset) * 11,
    y: tip.y - Math.sin(angle + offset) * 11
  });
  return line(wing(-0.55), tip, wing(0.55));
}
const polygon = (...coordinates: Point[]): Figure => ({ type: 'polygon', attrs: { coordinates } });
const horizontal = (from: number, to: number, y: number) => line({ x: from, y }, { x: to, y });
const vertical = (x: number, height: number) => line({ x, y: 0 }, { x, y: height });
const caption = (text: string, x: number, y: number): Figure =>
  ({ type: 'text', attrs: { text, x, y, baseline: 'bottom' },
    styles: { backgroundColor:'transparent', paddingLeft:0, paddingRight:0, paddingTop:0, paddingBottom:0 } });

const priceText = new Intl.NumberFormat(appLocale, { maximumFractionDigits: 8 });
const axisPrices = new Map<string,Intl.NumberFormat>();
export function drawingAxisPrice(value:number,precision:number,locale=appLocale):string {
  const key=locale+':'+precision;
  let formatter=axisPrices.get(key);
  if(!formatter){
    formatter=new Intl.NumberFormat(locale,{minimumFractionDigits:precision,maximumFractionDigits:precision});
    axisPrices.set(key,formatter);
  }
  return formatter.format(value);
}
const valueText = new Intl.NumberFormat(appLocale, { maximumFractionDigits: 2 });
const positionPercent = new Intl.NumberFormat(appLocale, { maximumFractionDigits: 3 });

// Each key identifies which of the two original anchors supplies its x and y.
// Moving an edge therefore changes exactly one coordinate, even for a reversed drawing.
export const zoneGrips = [
  [0,0],[2,0],[1,0],[1,2],[1,1],[2,1],[0,1],[0,2]
] as const;
export function zoneHandles(a: Point, b: Point): Figure[] {
  const xs = [a.x,b.x,(a.x+b.x)/2], ys = [a.y,b.y,(a.y+b.y)/2];
  return zoneGrips.map(([x,y],i) => ({ key: 'zone-grip-' + i, type: 'rect',
    attrs: { x: xs[x]-4.5, y: ys[y]-4.5, width: 9, height: 9 },
    styles: { style: 'stroke_fill', color: '#ffffff', borderColor: '#2962ff', borderSize: 2, borderStyle: 'solid', borderRadius: 2 } }));
}

let measure: CanvasRenderingContext2D | null | undefined;
export function zoneTextWidth(text: string, size: number, weight: string): number {
  measure ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!measure) return text.length * size * .6;
  measure.font = `${weight} ${size}px sans-serif`;
  return measure.measureText(text).width;
}

export const noteWrapWidth = 240;
export const notePadding = 3;

// A style belongs to an overlay. Keep only the latest measurement, releasing
// the text when its owner goes away. Panning alone cannot change line breaks.
const noteMeasurements=new WeakMap<DrawingStyle,{
  text:string;size:number;weight:string;wrap:boolean;rows:string[];width:number;
}>();
export function noteTextLayout(text: string, style?: DrawingStyle) {
  const options = style?.note ?? noteSettings;
  const size = style?.fontSize ?? 12;
  const weight = `${options.italic ? 'italic ' : ''}${options.bold ? 'bold' : 'normal'}`;
  const spacing = size + 3;
  const cached=style && noteMeasurements.get(style);
  if(cached && cached.text===text && cached.size===size && cached.weight===weight && cached.wrap===options.wrap){
    return {rows:cached.rows.slice(),size,weight,spacing,width:cached.width,height:cached.rows.length*spacing+2*notePadding,options};
  }
  const measure = (value: string) => zoneTextWidth(value, size, weight);
  const rows = text.split(/\r?\n/).flatMap(line => {
    if (!options.wrap || measure(line) <= noteWrapWidth) return [line];
    const wrapped: string[] = [];
    const chars = Array.from(line);
    let start = 0;
    while (start < chars.length) {
      let end = start+1;
      let part=chars[start];
      while (end < chars.length && measure(part+chars[end]) <= noteWrapWidth) part+=chars[end++];
      if (end < chars.length) {
        let wordEnd = end;
        while (wordEnd > start+1 && !/\s/.test(chars[wordEnd - 1])) wordEnd--;
        if (wordEnd > start+1) end = wordEnd;
      }
      wrapped.push(chars.slice(start,end).join('').trimEnd());
      start=end;
      while (chars[start] === ' ') start++;
    }
    return wrapped;
  });
  const width = Math.ceil(rows.reduce((max,row)=>Math.max(max,measure(row)),0)) + 2 * notePadding;
  if(style)noteMeasurements.set(style,{text,size,weight,wrap:options.wrap,rows:rows.slice(),width});
  return { rows, size, weight, spacing, width, height: rows.length * spacing + 2 * notePadding, options };
}

function noteFigures(anchor: Point, text: string, style: DrawingStyle, selected: boolean): Figure[] {
  const { rows, width, height, size, weight, spacing, options } = noteTextLayout(text,style);
  const { x, y } = anchor;
  const fill = style.fill.slice(0,7) + Math.round(style.fillOpacity * 255 / 100).toString(16).padStart(2,'0');
  return [{ key:'note-body', type:'rect', attrs:{ x,y,width,height },
    styles:{ style:'stroke_fill', color:options.background ? fill : '#00000000',
      borderColor:selected ? '#2962ff' : options.border ? style.stroke : '#00000000',
      borderSize:1, borderStyle:'solid' } },
    ...rows.map((row,index): Figure => ({
      type:'text', attrs:{ text:row, x:x+notePadding, y:y+notePadding+spacing*(index+.5), baseline:'middle' },
      styles:{ size, weight, family:'sans-serif', color:style.textColor, backgroundColor:'transparent',
        paddingLeft:0,paddingRight:0,paddingTop:0,paddingBottom:0 }, ignoreEvent:true
    }))];
}

export function zoneLabelLayout(a: Point, b: Point, bounds: Bounds, text: string, style?: DrawingStyle) {
  const z = style?.zone ?? { ...zoneSettings, middle: false };
  const left = Math.min(a.x,b.x), right = Math.max(a.x,b.x);
  const x = style?.extent === 'left' || style?.extent === 'both' ? Math.min(left,0) : left;
  const end = style?.extent === 'right' || style?.extent === 'both' ? Math.max(right,bounds.width) : right;
  const top = Math.min(a.y,b.y), bottom = Math.max(a.y,b.y), mid = (top+bottom)/2;
  const size = style?.fontSize ?? 12;
  const weight = [z.italic ? 'italic' : '',z.bold ? 'bold' : ''].filter(Boolean).join(' ') || 'normal';
  const rows = text && style?.labels !== false ? text.split(/\r?\n/) : [];
  const labelLeft = left+5, labelRight = right-5;
  const labelX = z.align === 'left' ? labelLeft : z.align === 'right' ? labelRight : (left+right)/2;
  const spacing = size+3;
  const rowCount = Math.max(1,rows.length);
  const labelY = z.placement === 'above' ? top-5-(rowCount-.5)*spacing :
    z.placement === 'below' ? bottom+5+spacing/2 : mid-(rowCount-1)*spacing/2;
  const textWidth = Math.max(0,...rows.map(row => zoneTextWidth(row,size,weight)));
  const textLeft = labelX - (z.align === 'center' ? textWidth/2 : z.align === 'right' ? textWidth : 0);
  const textBottom = labelY + (rowCount-1)*spacing + size/2;
  const fits = textWidth <= labelRight-labelLeft && textLeft >= 0 && textLeft+textWidth <= bounds.width &&
    labelY-size/2 >= 0 && textBottom <= bounds.height &&
    (z.placement !== 'inside' || size+(rowCount-1)*spacing+4 <= bottom-top);
  return {settings:z, x, end, top, bottom, mid, size, weight, rows, labelLeft, labelRight, labelX, labelY,
    spacing, textLeft, textWidth, fits};
}

function zoneFigures(a: Point, b: Point, bounds: Bounds, text: string, style?: DrawingStyle, editing = false): Figure[] {
  const { settings:z, x, end, top, bottom, mid, size, weight, rows, labelX, labelY, spacing, textLeft, textWidth, fits } =
    zoneLabelLayout(a,b,bounds,text,style);
  const figures: Figure[] = [{ type:'rect', attrs:{ x, y:top, width:Math.max(2,end-x), height:Math.max(2,bottom-top) },
    styles: { style: z.background ? 'stroke_fill' : 'stroke' } }];
  const segment = (from: number,to: number) => {
    if (to > from) figures.push({ ...horizontal(from,to,mid), styles: { color:z.middleColor,size:z.middleWidth,
      style:z.middleDash === 'solid' ? 'solid' : 'dashed', dashedValue:z.middleDash === 'dotted' ? [1,4] : [10,6] } });
  };
  if (z.middle) {
    if (fits && textWidth > 0 && z.placement === 'inside') {
      segment(x,Math.min(end,textLeft-5)); segment(Math.max(x,textLeft+textWidth+5),end);
    } else segment(x,end);
  }
  if (fits && !editing) rows.forEach((row,i) => figures.push({ type:'text', attrs:{ text:row,x:labelX,y:labelY+i*spacing,align:z.align,baseline:'middle' },
    styles:{ color:style?.textColor, size, weight, family:'sans-serif', backgroundColor:'transparent',paddingLeft:0,paddingRight:0,paddingTop:0,paddingBottom:0 },
    ignoreEvent:true }));
  return figures;
}

function positionFigures(kind: PositionKind, coordinates: readonly Point[], bounds: Bounds, text: string, options?: PositionFigureOptions): Figure[] {
  const [entry, stop, target, end] = coordinates;
  if (!options || coordinates.length !== 4 || !entry || !stop || !target || !end ||
      !coordinates.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return [];
  const style = { ...DEFAULT_POSITION_STYLE, ...options.style };
  const left = Math.min(entry.x, end.x);
  const right = Math.max(entry.x, end.x);
  const borderStyle = style.dash === 'solid' ? 'solid' : 'dashed';
  const dashes = style.dash === 'dotted' ? [1, 4] : [6, 4];
  const bandColor = (color: string) => color.length === 9 ? color : color + Math.round(style.fillOpacity * 255 / 100).toString(16).padStart(2, '0');
  const zone = (level: Point, color: string): Figure => ({
    type: 'rect',
    attrs: { x: left, y: Math.min(entry.y, level.y), width: Math.max(2, right - left), height: Math.abs(level.y - entry.y) },
    styles: { style: 'fill', color: bandColor(color) }
  });
  const lineAt = (level: Point, color: string): Figure => ({
    ...horizontal(left, right, level.y),
    styles: { color, size: style.width, style: borderStyle, dashedValue: dashes }
  });
  const figures = [zone(target, style.rewardColor), zone(stop, style.riskColor), lineAt(entry, style.stroke),
    lineAt(stop, style.riskColor), lineAt(target, style.rewardColor)];
  const snapshot = options.progress;
  if (snapshot && [snapshot.entryX, snapshot.pixel.x, snapshot.pixel.y].every(Number.isFinite)) {
    const { pixel } = snapshot;
    const startX = Math.max(left, Math.min(right, snapshot.entryX));
    const endX = Math.max(startX, Math.min(right, pixel.x));
    const progressY = Math.max(Math.min(stop.y,target.y),Math.min(Math.max(stop.y,target.y),pixel.y));
    const profit = (pixel.y-entry.y)*(target.y-entry.y) >= 0;
    if (endX > startX && progressY !== entry.y) {
      figures.splice(2,0,{ type:'rect', ignoreEvent:true, attrs:{x:startX,y:Math.min(entry.y,progressY),
        width:endX-startX,height:Math.abs(progressY-entry.y)},
        styles:{style:'fill',color:bandColor(profit ? style.rewardColor : style.riskColor)} });
    }
    if (endX > startX || pixel.y !== entry.y) {
      figures.push({ ...line({x:startX,y:entry.y},{x:endX,y:pixel.y}), ignoreEvent:true,
        styles:{color:'#737b87',size:1,style:'dashed',dashedValue:[4,5]} });
    }
  }
  if (!style.labels || options.showDetails === false || right <= 0 || left >= bounds.width) return figures;
  const x = (Math.max(0,left)+Math.min(bounds.width,right))/2;
  const red = positionBadgeColor(style.riskColor), green = positionBadgeColor(style.rewardColor);
  const labelWidth = (content: string) => Math.min(bounds.width, (options.measureLabel?.(content,style.fontSize)
    ?? content.length * style.fontSize/2) + 12);
  const centerLabel = (width: number) => Math.max(width/2,Math.min(bounds.width-width/2,x));
  const label = (content: string, y: number, color: string, center = centerLabel(labelWidth(content))): Figure => {
    return { type:'text', attrs:{text:content,x:center,y,align:'center',baseline:'middle'},
      styles:{color:style.textColor,size:style.fontSize,weight:'600',family:'sans-serif',backgroundColor:color,
        borderRadius:4,paddingLeft:6,paddingRight:6,paddingTop:2,paddingBottom:2},ignoreEvent:true };
  };
  const badgeHeight = style.fontSize+4;
  const levelText = (name: string, value: number, entryPrice: number, balance?: number) => {
    const move = Math.abs(value-entryPrice);
    const ticks = Math.round(move/options.spec.tickSize);
    return `${name}: ${priceText.format(move)} (${positionPercent.format(move/entryPrice*100)}%) ${priceText.format(ticks)}` +
      (balance === undefined ? '' : `, ${translate('Количество')}: ${valueText.format(balance)}`);
  };
  const clamp = (y: number) => Math.max(badgeHeight/2,Math.min(bounds.height-badgeHeight/2,y));
  const [entryPrice,stopPrice,targetPrice] = options.anchors.map(anchor => anchor.value);
  let summary: ReturnType<typeof calculatePosition> | undefined;
  try {
    summary = calculatePosition(kind, options.anchors, options.settings, options.spec);
  } catch { /* During a drag the handle can briefly enter an invalid position. */ }
  if ([entryPrice,stopPrice,targetPrice].every(value => Number.isFinite(value) && value > 0)) {
    const { accountBalance } = options.settings;
    figures.push(label(levelText(translate('Стоп'),stopPrice,entryPrice,summary && accountBalance-summary.monetaryRisk),clamp(stop.y+Math.sign(stop.y-entry.y)*(badgeHeight/2+5)),red));
    figures.push(label(levelText(translate('Цель'),targetPrice,entryPrice,summary && accountBalance+summary.netProfit),clamp(target.y+Math.sign(target.y-entry.y)*(badgeHeight/2+5)),green));
  }
  if (summary) {
    const pnl = snapshot && (snapshot.value-entryPrice)*(kind === 'longPosition' ? 1 : -1);
    const badge = pnl === undefined ? DEFAULT_POSITION_STYLE.stroke : pnl < 0 ? red : green;
    const status = pnl === undefined ? `${translate('Ожидает входа')}: ${priceText.format(entryPrice)}`
      : `${translate(snapshot?.state === 'open' ? 'Откр. поз.' : 'Закр. поз.')} ${translate('ПР/УБ')}: ${priceText.format(pnl)}`;
    const result = `${status}, ${translate('Кол-во')}: ${priceText.format(summary.quantity)}`;
    const ratio = `${translate('Соотношение риск/прибыль')}: ${valueText.format(summary.rewardToRisk)}`;
    const width = Math.max(labelWidth(result),labelWidth(ratio));
    const center = centerLabel(width);
    const rowHeight = style.fontSize+1;
    const height = rowHeight*2+4;
    const top = entry.y + height + 5 <= bounds.height ? Math.max(0,entry.y+5) : Math.max(0,Math.min(bounds.height-height,entry.y-height-5));
    figures.push({ key:'position-summary',type:'rect',attrs:{x:center-width/2,y:top,width,height},
      styles:{style:'fill',color:badge,borderRadius:4},ignoreEvent:true });
    figures.push({ ...label(result,top+2+rowHeight/2,'transparent',center),key:'position-summary-row' });
    figures.push({ ...label(ratio,top+2+rowHeight*1.5,'transparent',center),key:'position-summary-row' });
  }
  if (text) figures.push(label(text,clamp(Math.min(stop.y,target.y)-badgeHeight-7),'#4d596c'));
  return figures;
}

export function positionBadgeColor(color: string): string {
  return /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(color) ? color.slice(0,7) : DEFAULT_POSITION_STYLE.stroke;
}

function extended(start: Point, end: Point, extent: DrawingStyle['extent'], width: number): [Point, Point] {
  if (!extent || extent === 'none' || start.x === end.x) return [start, end];
  const [left, right] = start.x < end.x ? [start, end] : [end, start];
  const at = (x: number) => ({ x, y: left.y + (right.y - left.y) * (x - left.x) / (right.x - left.x) });
  return [extent === 'right' ? left : at(Math.min(0, left.x)), extent === 'left' ? right : at(Math.max(width, right.x))];
}

function channelOffset(first: Point, second: Point, third: Point) {
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  const squareLength = dx * dx + dy * dy;
  const distance = squareLength < 1 ? 0 : ((third.x - first.x) * -dy + (third.y - first.y) * dx) / squareLength;
  return (point: Point, proportion: number) =>
    ({ x: point.x - dy * distance * proportion, y: point.y + dx * distance * proportion });
}

function fibFigures(kind: DrawingKind, points: readonly Point[], width: number, style?: DrawingStyle, anchors?:readonly Anchor[]): Figure[] {
  const [a, b, c] = points;
  if (!b) return [];
  const fib = style?.fib ?? initialFib(kind, true);
  const extent = style?.extent ?? initialExtent(kind);
  const figures: Figure[] = [];
  const guide = kind === 'fibExtension' && c ? [a, b, c] : [a, b];
  if (fib.guide || (!c && kind !== 'fibRetracement')) figures.push({ ...line(...guide), styles: {
    color: fib.guideColor, size: fib.guideWidth, style: fib.guideDash === 'solid' ? 'solid' : 'dashed',
    dashedValue: fib.guideDash === 'dotted' ? [1, 4] : [6, 4] } });
  if (!c && kind !== 'fibRetracement') return figures;
  const offset = kind === 'fibChannel' && c ? channelOffset(a, b, c) : undefined;
  if (offset) {
    const base = extended(a, b, extent, width);
    const top = extended(offset(a, 1), offset(b, 1), extent, width);
    figures.push({ ...polygon(...base, top[1], top[0]), styles: { style: 'fill' } });
  }
  const colored=fib.levels.filter(l=>l.enabled && l.color).length>1;
  let prior:Point[]|undefined;
  const bands:Figure[]=[];
  for (const level of fib.levels) {
    if (!level.enabled) continue;
    const ratio = fib.reverse !== (kind === 'fibRetracement') ? 1 - level.ratio : level.ratio;
    const origin = kind === 'fibExtension' ? c : a;
    const y = origin.y + (b.y - a.y) * ratio;
    const endX = kind === 'fibExtension' ? c.x + Math.max(2, Math.abs(b.x - a.x)) : b.x === a.x ? b.x + 2 : b.x;
    const [start, end] = extended(offset ? offset(a, ratio) : { x: origin.x, y },
      offset ? offset(b, ratio) : { x: endX, y }, extent, width);
    if(!offset && level.color && prior && colored){
      bands.push({...polygon(...prior,end,start),styles:{style:'fill',color:level.color.slice(0,7)+'30'},ignoreEvent:true});
    }
    prior=[start,end];
    figures.push({ ...line(start, end), styles: level.color ? { color: level.color } : undefined });
    if (style?.labels !== false) {
      const left = start.x < end.x ? start : end;
      const right = start.x < end.x ? end : start;
      const x = Math.max(0, left.x) + 3;
      const labelY = left.y + (right.y - left.y) * (x - left.x) / (right.x - left.x || 1);
      const base=anchors?.[kind==='fibExtension'?2:0];
      const price=base && anchors?.[1] && !offset ? base.value+(anchors[1].value-anchors[0].value)*ratio : undefined;
      const name=fib.percent ? priceText.format(level.ratio*100)+'%' : priceText.format(level.ratio);
      const tag=caption(name+(price!==undefined && colored?' ('+priceText.format(Number(price.toPrecision(6)))+')':''),x,labelY-2);
      if(level.color)tag.styles={...(tag.styles as object),color:level.color};
      figures.push(tag);
    }
  }
  return [...bands,...figures];
}

function geometry(kind: Exclude<DrawingKind, PositionKind | AddedDrawing>, coordinates: readonly Point[], bounds: Bounds, style?: DrawingStyle, anchors?:readonly Anchor[]): Figure[] {
  const [first, second, third] = coordinates;
  if (!first) return [];
  switch (kind) {
    case 'horizontalRay': return [horizontal(first.x, bounds.width, first.y)];
    case 'level': return [horizontal(0, bounds.width, first.y)];
    case 'verticalLine': return [vertical(first.x, bounds.height)];
    case 'crossLine': return [horizontal(0, bounds.width, first.y), vertical(first.x, bounds.height)];
    case 'note': return [];
  }
  if (!second) return [];
  switch (kind) {
    case 'trend': return [line(...extended(first, second, style?.extent, bounds.width))];
    case 'marker': return [{ ...line(...coordinates), styles: { lineCap: 'round', lineJoin: 'round' } }];
    case 'path': {
      const tip = coordinates.at(-1)!;
      const curve = line(...coordinates);
      for (let index = coordinates.length - 2; index >= 0; index--) {
        const from = coordinates[index];
        if (from.x !== tip.x || from.y !== tip.y) return [curve, arrowhead(from, tip)];
      }
      return [curve];
    }
    case 'zone': return [];
    case 'parallelChannel': {
      if (!third) return [line(first, second)];
      const offset = channelOffset(first, second, third);
      const base = extended(first, second, style?.extent, bounds.width);
      const top = extended(offset(first, 1), offset(second, 1), style?.extent, bounds.width);
      const mid=extended(offset(first,.5),offset(second,.5),style?.extent,bounds.width);
      return [{...polygon(...base,top[1],top[0]),styles:{style:'fill'}},line(...base),line(...top),
        {...line(...mid),styles:{style:'dashed',dashedValue:[4,4]}}];
    }
    case 'fibChannel': case 'fibRetracement': case 'fibExtension': return fibFigures(kind, coordinates, bounds.width, style, anchors);
    case 'arrow': return [line(first, second), arrowhead(first, second)];
  }
}

export function drawingFigures(kind: DrawingKind, coordinates: readonly Point[], bounds: Bounds, text = '', position?: PositionFigureOptions,
  style?: DrawingStyle, editing = false, selected = false, anchors?: readonly Anchor[], series?: DrawingSeries): Figure[] {
  if (isPositionKind(kind)) return positionFigures(kind, coordinates, bounds, text, position);
  if (kind === 'zone') return coordinates.length >= 2 ? zoneFigures(coordinates[0],coordinates[1],bounds,text,style,editing) : [];
  const first = coordinates[0];
  if(kind==='chartIcon' && first){
    const size=Math.max(16,(style?.fontSize??12)*2);
    return [
      {type:'rect',attrs:{x:first.x-size/2,y:first.y-size/2,width:size,height:size},
       styles:{style:'stroke_fill',color:'transparent',borderColor:selected?'#2962ff':'transparent',borderSize:1}},
      {type:'text',attrs:{text:text||'★',x:first.x,y:first.y,align:'center',baseline:'middle'},
       styles:{size,color:style?.stroke??'#2962ff',backgroundColor:'transparent',paddingLeft:0,paddingRight:0,paddingTop:0,paddingBottom:0}}
    ];
  }
  if((kind==='anchoredText'||kind==='anchoredNote')&&first&&!editing){
    const enabled=kind==='anchoredNote';
    const appearance={...noteStyle,...style,note:{...noteSettings,background:enabled,border:enabled,...style?.note}};
    const {width,height}=noteTextLayout(text||'…',appearance);
    return noteFigures({x:Math.max(0,Math.min(first.x,bounds.width-width)),y:Math.max(0,Math.min(first.y,bounds.height-height))},
      text||'…',appearance,selected);
  }
  if (kind === 'note') return first && text && !editing ? noteFigures(first,text,style ?? noteStyle,selected) : [];
  if (kind === 'chartTable' && first) return tableFigures(first,text,style);
  const figures = isAddedDrawing(kind) ? extraDrawingFigures(kind, coordinates, bounds, style, anchors, series) : geometry(kind, coordinates, bounds, style, anchors);
  if (kind === 'level' && first && text) {
    text.split(/\r?\n/).forEach((row,i) => figures.push({ type:'text', attrs:{text:row,x:first.x+4,y:first.y+4+i*((style?.fontSize ?? 12)+2),baseline:'top'}, styles:{backgroundColor:'transparent'},ignoreEvent:true }));
  } else if (text && first) {
    const anchor = (kind === 'priceNote' || kind === 'callout') && coordinates[1] || first;
    figures.push(caption(text, anchor.x + 5, anchor.y - 4));
  }
  return figures;
}

function tableFigures(point: Point, text: string, style?: DrawingStyle): Figure[] {
  const rows = text ? text.split(/\r?\n/,24).map(row=>row.split(/\t|\|/,8).map(cell=>cell.trim())) :
    [[translate('Заголовок'),translate('Значение')]];
  const columns = Math.max(...rows.map(row=>row.length));
  const height = (style?.fontSize ?? 12)+10;
  const width = Math.min(140,Math.max(76,...rows.flatMap(row=>row.map(cell=>cell.length*7+12))));
  const figures: Figure[] = [];
  rows.forEach((row,i)=>{
    for (let j=0;j<columns;j++) {
      const x = point.x+j*width, y = point.y+i*height;
      figures.push({type:'rect',attrs:{x,y,width,height}});
      const value = row[j];
      if (value) {
        const capacity = Math.floor((width-12)/((style?.fontSize ?? 12)*.59));
        const shortened = value.length>capacity ? value.slice(0,Math.max(1,capacity-1))+'…' : value;
        figures.push(caption(shortened,x+5,y+height-5));
      }
    }
  });
  return figures;
}

type SelectionRect = { left: number; right: number; top: number; bottom: number };

export function intersectsDrawing(figures: readonly Figure[], box: SelectionRect): boolean {
  const inside = ({x,y}: Point) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
  const corners = [{x:box.left,y:box.top},{x:box.right,y:box.top},{x:box.right,y:box.bottom},{x:box.left,y:box.bottom}];
  function crosses(a: Point, b: Point) {
    if (inside(a)||inside(b)) return true;
    const dx=b.x-a.x, dy=b.y-a.y;
    const intersects = (edge: number, start: number, delta: number, other: number, change: number, low: number, high: number) => {
      if (!delta) return false;
      const t=(edge-start)/delta, at=other+t*change;
      return t>=0 && t<=1 && at>=low && at<=high;
    };
    return [box.left,box.right].some(x=>intersects(x,a.x,dx,a.y,dy,box.top,box.bottom)) ||
      [box.top,box.bottom].some(y=>intersects(y,a.y,dy,a.x,dx,box.left,box.right));
  }
  return figures.some(figure => {
    if (figure.type==='rect') {
      const {x,y,width,height}=figure.attrs as Point & Bounds;
      return Math.max(x,box.left)<=Math.min(x+width,box.right) && Math.max(y,box.top)<=Math.min(y+height,box.bottom);
    }
    if (figure.type==='text') return inside(figure.attrs as Point);
    const {coordinates}=figure.attrs as {coordinates: Point[]};
    if (coordinates.some((a,i)=>i>0 && crosses(coordinates[i-1],a))) return true;
    if (figure.type!=='polygon' || !coordinates.length) return false;
    if (crosses(coordinates.at(-1)!,coordinates[0])) return true;
    return corners.some(p => coordinates.reduce((insidePolygon,a,i) => {
      const b=coordinates[(i+1)%coordinates.length];
      return (a.y>p.y)!==(b.y>p.y) && p.x < a.x+(b.x-a.x)*(p.y-a.y)/(b.y-a.y) ? !insidePolygon : insidePolygon;
    },false));
  });
}
