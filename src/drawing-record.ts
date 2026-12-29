import type { Drawing } from './model.ts';

export function drawingRecord(drawing: Drawing): string {
  const { id, kind, text, name, style, locked, hidden, position, attachment } = drawing;
  const attributes = style && {
    stroke: style.stroke, fill: style.fill, textColor: style.textColor,
    width: style.width, dash: style.dash, fillOpacity: style.fillOpacity, fontSize: style.fontSize,
    labels: style.labels, riskColor: style.riskColor, rewardColor: style.rewardColor,
    intervals: style.intervals, extent: style.extent, fib: style.fib, zone: style.zone, note: style.note
  };
  const settings = position && {
    accountBalance: position.accountBalance, riskMode: position.riskMode, riskPercent: position.riskPercent,
    riskAmount: position.riskAmount, sizingMode: position.sizingMode, manualQuantity: position.manualQuantity,
    feePercent: position.feePercent
  };
  return JSON.stringify({ id, kind, text, name, screen:drawing.screen, style: attributes, locked, hidden, crossingAlert: drawing.crossingAlert, layer: drawing.layer, position: settings, attachment,
      anchors: drawing.anchors.map(({ timestamp, value }) => ({ timestamp, value })) });
}
