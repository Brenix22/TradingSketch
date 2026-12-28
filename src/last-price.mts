import { marketLabel } from './localized-market.mts';
import { chartTicker } from './tab-title.ts';
import { registerOverlay, type Chart, type KLineData } from 'klinecharts';
import { CHART_FONT } from './appearance.mts';
import { quoteTextColor } from './chart-colors.mts';
import { instrumentParts, type Instrument } from './model.ts';

const badge = 'analogue-current-symbol';

// KLineChart 10.1.1 pins the last-price line and axis label to 5–98% of
// the pane. Use the same projection as the candles and symbol badge instead.
export function alignLastPrice(chart: Chart): void {
  const paneId = 'candle_pane';
  const axis = chart.getYAxes({ paneId })[0];
  if (!axis) return;
  const projectIndicator = axis.convertToNicePixel.bind(axis);
  axis.convertToNicePixel = value => {
    if (value !== chart.getDataList().at(-1)?.close) return projectIndicator(value);
    const height = chart.getSize(paneId, 'main')?.height ?? 0;
    const y = axis.convertToPixel(value);
    // Both text rows are painted around the anchor. Keep the whole group
    // outside the canvas even if the price is only one pixel out of view.
    return y >= 0 && y < height ? y : -Math.max(height, 64);
  };
}

function priceBadgeColor(chart: Chart): string {
  const { compareRule, upColor, downColor, noChangeColor } = chart.getStyles().candle.priceMark.last;
  const bars = chart.getDataList();
  const current = bars.at(-1);
  if (!current) return noChangeColor;
  const reference = compareRule === 'current_open' ? current.open : bars.at(-2)?.close ?? current.close;
  if (current.close > reference) return upColor;
  if (current.close < reference) return downColor;
  return noChangeColor;
}

registerOverlay<string>({
  name: badge, totalStep: 2, needDefaultPointFigure: false,
  needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
  createPointFigures: ({ chart, coordinates, bounding, overlay }) => {
    if (!coordinates.length || coordinates[0].y < 0 || coordinates[0].y >= bounding.height) return [];
    const backgroundColor = priceBadgeColor(chart);
    return [{
      type: 'text', ignoreEvent: true,
      attrs: { x: bounding.width - 1, y: coordinates[0].y, text: overlay.extendData, align: 'right', baseline: 'middle' },
      styles: { style: 'fill', backgroundColor, color: quoteTextColor(backgroundColor), family: CHART_FONT, size: 12, borderRadius: 2,
        paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2 }
    }];
  }
});

export function setPriceBadge(chart: Chart, instrument: Instrument, bar?: KLineData) {
  if (!bar) { chart.removeOverlay({ id: badge }); return; }
  const color = quoteTextColor(priceBadgeColor(chart));
  const last = chart.getStyles().candle.priceMark.last;
  // The axis and countdown use KLineChart's candle color; their foreground is a fixed style.
  if (last.text.color !== color) {
    chart.setStyles({ candle: { priceMark: { last: { text: { color }, extendTexts: last.extendTexts.map(text => ({ ...text, color })) } } } });
  }
  const [source,symbol] = instrumentParts(instrument);
  const view = { id: badge, name: badge, lock: true, points: [{ timestamp: bar.timestamp, value: bar.close }],
    extendData: document.documentElement.hasAttribute('data-web')
      ? chartTicker(symbol,source==='binance')
      : source === 'binance' ? symbol : `${symbol} · ${marketLabel(source)}` };
  if (chart.getOverlays({ id: badge }).length) chart.overrideOverlay(view);
  else chart.createOverlay(view);
}

export function candleCountdown(open: number, duration: number, now: number): string {
  if (now < open || now >= open + duration) return '';
  const remaining = Math.ceil((open + duration - now) / 1000);
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor(remaining / 60) % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (hours ? hours + ':' : '') + pad(minutes) + ':' + pad(remaining % 60);
}
