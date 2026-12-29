import { registerFigure, utils, type Chart, type Coordinate, type OverlayFigure, type TextAttrs, type TextStyle } from 'klinecharts';
import type { DrawingStyle } from './model.ts';

type Rect = Coordinate & { width: number; height: number };
type Geometry = { points: Coordinate[]; closed: boolean; area?: number };
type Target = { rank: number; distance: number; selected: boolean; area: number };
type HitTest = (point: Coordinate) => Target | undefined;
type HitPass = { seen: Set<string>; tests: HitTest[]; last?: { point: Coordinate; test?: HitTest } };

const passes = new WeakMap<Chart, HitPass>();
// Keep only the last rendered geometry for pointer priority between canvas draws.
const painted = new WeakMap<Chart,HitPass>();
export function overDrawing(chart:Chart,point:Coordinate){
  const pass=painted.get(chart);
  return !!pass&&chart.getOverlays().some(item=>item.visible&&pass.seen.has(item.id))&&pass.tests.some(test=>test(point));
}
const targetName = 'analogue-drawing-hit';
registerFigure<{ accepts: (point: Coordinate) => boolean }>({
  name: targetName,
  draw() {},
  checkEventOn: (point, { accepts }) => accepts(point)
});

function pathDistance(point: Coordinate, { points, closed }: Geometry): number {
  let distance = Infinity;
  for (let i = 1; i < points.length + Number(closed); i++) {
    const a = points[i - 1], b = points[i % points.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared)) : 0;
    distance = Math.min(distance, Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy));
  }
  return distance;
}

function polygonArea(points: Coordinate[]): number {
  return Math.abs(points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length];
    return sum + a.x * b.y - a.y * b.x;
  }, 0)) / 2;
}

const touchPlot = typeof matchMedia==='function' && document.documentElement.hasAttribute('data-web')
  ? matchMedia('(pointer:coarse)') : undefined;

function hitTest(figure: OverlayFigure, style: DrawingStyle, selected: boolean): HitTest | undefined {
  const ink = figure.styles as { style?: string; size?: number; borderSize?: number; color?: string } | undefined;
  const result = (rank: number, distance: number, area = Infinity): Target => ({ rank, distance, selected, area });
  if (figure.type === 'text') {
    const textStyle = { size: style.fontSize ?? 12, paddingLeft: 0, paddingRight: 0,
      ...figure.styles as Partial<TextStyle> };
    return point => utils.checkCoordinateOnText(point, figure.attrs as TextAttrs,
      textStyle) ? result(2, 0) : undefined;
  }
  let points: Coordinate[];
  const closed = figure.type === 'rect' || figure.type === 'polygon';
  if (figure.type === 'rect') {
    const { x, y, width, height } = figure.attrs as Rect;
    if (figure.key === 'note-body') return point => utils.checkCoordinateOnRect(point, {x,y,width,height}) ? result(2,0) : undefined;
    if (figure.key?.startsWith('zone-grip-')) {
      const center = { x: x + width / 2, y: y + height / 2 };
      return point => utils.checkCoordinateOnRect(point, { x, y, width, height })
        ? result(3, Math.hypot(point.x - center.x, point.y - center.y)) : undefined;
    }
    points = [{ x, y }, { x: x + width, y }, { x: x + width, y: y + height }, { x, y: y + height }];
  } else {
    points = (figure.attrs as { coordinates: Coordinate[] }).coordinates;
  }
  if (!points?.length || points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return;
  const hasBorder = ink?.style !== 'fill' || figure.type === 'rect';
  const fillColor = ink?.color;
  const hasFill = closed && ink?.style !== 'stroke' && (fillColor?.length === 9 ? !fillColor.endsWith('00') : style.fillOpacity > 0);
  const geometry: Geometry = { points, closed };
  const area = hasFill ? polygonArea(points) : Infinity;
  const tolerance = Math.max(touchPlot?.matches ? 10 : 4, 2 + (ink?.borderSize ?? ink?.size ?? style.width) / 2);
  return point => {
    if (hasBorder) {
      const distance = pathDistance(point, geometry);
      if (distance <= tolerance) return result(2, distance);
    }
    if (hasFill && utils.checkCoordinateOnPolygon(point, { coordinates: points })) return result(1, 0, area);
  };
}

function accepts(pass: HitPass, test: HitTest, point: Coordinate): boolean {
  if (!pass.last || pass.last.point.x !== point.x || pass.last.point.y !== point.y) {
    let best: Target | undefined;
    let winner: HitTest | undefined;
    for (const candidate of pass.tests) {
      const hit = candidate(point);
      if (!hit) continue;
      // Later layers break ties. An active grip wins over another grip at the same spot.
      if (!best || hit.rank > best.rank || hit.rank === best.rank &&
          (hit.rank === 3 && hit.selected !== best.selected ? hit.selected :
            hit.distance < best.distance || hit.distance === best.distance && hit.area <= best.area)) {
        best = hit;
        winner = candidate;
      }
    }
    pass.last = { point: { x: point.x, y: point.y }, test: winner };
  }
  return pass.last.test === test;
}

export function drawingHitTargets(chart: Chart, id: string, figures: OverlayFigure[], style: DrawingStyle,
  selected: boolean): OverlayFigure[] {
  let pass = passes.get(chart);
  if (!pass || pass.seen.has(id)) {
    // The overlay canvas rebuilds all visible figures in one synchronous draw pass.
    const current: HitPass = { seen: new Set(), tests: [] };
    passes.set(chart, current);
    painted.set(chart,current);
    queueMicrotask(() => { if (passes.get(chart) === current) passes.delete(chart); });
    pass = current;
  }
  const current = pass;
  current.seen.add(id);
  current.last = undefined;
  return figures.flatMap(figure => {
    if (figure.ignoreEvent) return [figure];
    const test = hitTest(figure, style, selected);
    if (!test) return [figure];
    current.tests.push(test);
    return [
      { ...figure, ignoreEvent: true },
      { type: targetName, key: figure.key, attrs: { accepts: (point: Coordinate) => accepts(current, test, point) } }
    ];
  });
}
