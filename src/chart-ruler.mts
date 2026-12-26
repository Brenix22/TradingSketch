import { phrase as uiPhrase, translate as uiText, appLocale } from './i18n.ts';
import { registerOverlay, utils, type Chart, type Coordinate, type OverlayFigure } from 'klinecharts';
import { CHART_FONT } from './appearance.mts';
import { crosshairDate } from './chart-date-format.mts';
import { magnetPlacement, pricePane, type DrawingSnap } from './drawing-magnet.mts';
import { measureRange } from './ruler-measurement.mts';

const name = 'analogue-ruler';
const id = 'analogue-ruler-reading';
const blue = '#2962ff';
const number = new Intl.NumberFormat(appLocale, { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat(appLocale, { notation: 'compact', maximumFractionDigits: 2 });
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
const signed = (value: number, format: Intl.NumberFormat) => (value > 0 ? '+' : '') + format.format(value);

function elapsedText(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  return [days && uiPhrase`${days}д`, hours && uiPhrase`${hours}ч`, minutes % 60 && uiPhrase`${minutes % 60} мин`]
    .filter(Boolean).join(' ') || uiText('0 мин');
}

function box(x: number, y: number, width: number, height: number, color: string): OverlayFigure {
  return { type: 'rect', attrs: { x, y, width, height }, styles: { style: 'fill', color }, ignoreEvent: true };
}

function label(x: number, y: number, text: string, color: string, align: 'left' | 'center' = 'center'): OverlayFigure {
  return { type: 'text', attrs: { x, y, text, align, baseline: 'middle' }, styles: {
    color: '#ffffff', backgroundColor: color, family: CHART_FONT, size: 12, paddingLeft: 5, paddingRight: 5,
    paddingTop: 2, paddingBottom: 2, borderRadius: 3
  }, ignoreEvent: true };
}

function guide(start: Coordinate, end: Coordinate, color: string): OverlayFigure[] {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const lines = [[start, end]];
  if (Math.hypot(end.x - start.x, end.y - start.y) > 10) {
    for (const delta of [-0.5, 0.5]) lines.push([end, {
      x: end.x - 6 * Math.cos(angle + delta), y: end.y - 6 * Math.sin(angle + delta)
    }]);
  }
  return lines.map(coordinates => ({ type: 'line', attrs: { coordinates }, styles: { color, size: 1 }, ignoreEvent: true }));
}

registerOverlay<{ tickSize: number }>({
  name, totalStep: 3, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
  createPointFigures({ overlay, coordinates, chart, bounding }) {
    const [a, b] = coordinates;
    const [first, last] = overlay.points;
    const handles: OverlayFigure[] = coordinates.map(({ x, y }) => ({
      type: 'circle', attrs: { x, y, r: 3.5 }, styles: {
        style: 'stroke_fill', borderColor: blue, color: '#ffffff', borderSize: 1.4
      }, ignoreEvent: true
    }));
    if (!a || !b || first?.timestamp === undefined || last?.timestamp === undefined
        || first.value === undefined || last.value === undefined) return handles;
    const measurement = measureRange(chart.getDataList(), { ...first, timestamp: first.timestamp, value: first.value },
      { ...last, timestamp: last.timestamp, value: last.value }, overlay.extendData?.tickSize ?? 0.01);
    const { change, percent, ticks, bars, volume, elapsed } = measurement;
    const ink = change < 0 ? '#b93849' : '#2c7967';
    const format = new Intl.NumberFormat(appLocale, { maximumFractionDigits: chart.getSymbol()?.pricePrecision ?? 2 });
    const changeLabel = uiPhrase`${signed(change, format)} (${percent === undefined ? '—' : signed(percent, number) + '%'}) · ${signed(ticks, number)} тиков`;
    const rows = [changeLabel, uiPhrase`Бары: ${number.format(bars)} · ${elapsedText(elapsed)}`, uiPhrase`Объём: ${compact.format(volume)}`];
    const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
    const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
    const width = Math.min(bounding.width, Math.ceil(Math.max(...rows.map(text => utils.calcTextWidth(text, 12, 'normal', CHART_FONT)))) + 16);
    const center = clamp(x, width / 2, bounding.width - width / 2);
    const panelTop = clamp(bottom + 9 + 56 <= bounding.height ? bottom + 9 : top - 65, 0, bounding.height - 56);
    return [
      box(left, top, Math.abs(b.x - a.x), bottom - top, ink + '31'),
      ...guide({ x: a.x, y }, { x: b.x, y }, ink),
      ...guide({ x, y: a.y }, { x, y: b.y }, ink),
      ...handles, box(center - width / 2, panelTop, width, 56, ink),
      ...rows.map((text, index) => label(center, panelTop + 12 + index * 16, text, ink))
    ];
  },
  createXAxisFigures({ overlay, coordinates, bounding, chart }) {
    if (coordinates.length < 2) return [];
    const xs = coordinates.map(p => p.x);
    const left = clamp(Math.min(...xs), 0, bounding.width), right = clamp(Math.max(...xs), 0, bounding.width);
    const intraday = ['minute', 'hour'].includes(chart.getPeriod()?.type ?? '');
    return [
      box(left, 0, right - left, bounding.height, blue + '36'),
      ...[...new Set(xs)].flatMap(x => {
        const time = overlay.points[xs.indexOf(x)].timestamp;
        if (time === undefined || x < 0 || x > bounding.width) return [];
        const text = crosshairDate(time, chart.getTimezone(), intraday);
        const half = utils.calcTextWidth(text, 12, 'normal', CHART_FONT) / 2 + 5;
        return [label(clamp(x, half, bounding.width - half), bounding.height / 2, text, blue)];
      })
    ];
  },
  createYAxisFigures({ overlay, coordinates, bounding, chart }) {
    if (coordinates.length < 2) return [];
    const ys = coordinates.map(p => p.y);
    const top = clamp(Math.min(...ys), 0, bounding.height), bottom = clamp(Math.max(...ys), 0, bounding.height);
    const format = new Intl.NumberFormat(appLocale, { maximumFractionDigits: chart.getSymbol()?.pricePrecision ?? 2 });
    return [
      box(0, top, bounding.width, bottom - top, blue + '36'),
      ...[...new Set(ys)].flatMap(y => {
        const value = overlay.points[ys.indexOf(y)].value;
        return value === undefined || y < 0 || y > bounding.height ? [] : [label(0, y, format.format(value), blue, 'left')];
      })
    ];
  }
});

export function mountRuler(chart: Chart, magnet: () => DrawingSnap, activeChanged: (active: boolean) => void) {
  let active = false;
  let present = false;
  const setActive = (value: boolean) => {
    active = value;
    activeChanged(value);
  };
  function clear() {
    if (!present) return;
    chart.removeOverlay({ id });
    present = false;
    setActive(false);
  }
  function start(tickSize: number) {
    clear();
    const created = chart.createOverlay({
      name, id, paneId: pricePane, lock: true, fixedZLevel: true, zLevel: Number.MAX_SAFE_INTEGER,
      extendData: { tickSize },
      onDrawing: magnetPlacement(chart, magnet),
      onDrawEnd: () => setActive(false)
    });
    present = created !== null;
    if (present) setActive(true);
  }
  return { start, clear, get active() { return active; }, get present() { return present; } };
}
