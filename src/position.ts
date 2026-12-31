import {
  DEFAULT_DRAWING_STYLE, contractInfo, instrumentParts, isSpotSource, spotMarketInfo, type Anchor, type DrawingKind, type DrawingStyle,
  type Instrument, type PositionKind, type PositionSettings, type SymbolName
} from './model.ts';

export type { PositionKind, PositionSettings } from './model.ts';

export type PositionSpec = {
  tickSize: number;
  quantityStep: number;
  multiplier: number;
  currency: string;
};

export const DEFAULT_POSITION_SETTINGS: Readonly<PositionSettings> = {
  accountBalance: 10_000,
  riskMode: 'percent',
  riskPercent: 1,
  riskAmount: 50,
  sizingMode: 'risk',
  manualQuantity: 1,
  feePercent: 0
};

export const DEFAULT_POSITION_STYLE = {
  ...DEFAULT_DRAWING_STYLE,
  stroke: '#797d88',
  fillOpacity: 20,
  textColor: '#ffffff',
  fontSize: 12,
  labels: true,
  riskColor: '#b22833',
  rewardColor: '#66bb6a'
} satisfies DrawingStyle;

// Binance USD-M exchangeInfo PRICE_FILTER and LOT_SIZE for the supported catalog.
const increments: Record<SymbolName, readonly [tickSize: number, quantityStep: number]> = {
  BTCUSDT: [0.1, 0.001],
  ETHUSDT: [0.01, 0.001],
  SOLUSDT: [0.01, 0.01],
  SPYUSDT: [0.01, 0.01],
  CLUSDT: [0.01, 0.01]
};

export function positionSpec(instrument: Instrument): PositionSpec {
  const [source, symbol] = instrumentParts(instrument);
  const spot = isSpotSource(source);
  const contract = spot ? spotMarketInfo(instrument) : contractInfo(symbol);
  if (contract) return { tickSize: contract.tickSize, quantityStep: contract.quantityStep, multiplier: 1, currency: 'USDT' };
  const [tickSize, quantityStep] = spot ? [0.01,0.000001] : increments[symbol];
  return { tickSize, quantityStep, multiplier: 1, currency: 'USDT' };
}

export function isPositionKind(kind: DrawingKind): kind is PositionKind {
  return kind === 'longPosition' || kind === 'shortPosition';
}

function positive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function decimalPlaces(value: number): number {
  const [coefficient, exponent] = value.toString().split('e');
  return Math.max(0, (coefficient.split('.')[1]?.length ?? 0) - Number(exponent ?? 0));
}

function incrementRound(value: number, step: number, mode: 'nearest' | 'down'): number {
  const scaled = value / step;
  const tolerance = Math.min(0.000001, Number.EPSILON * Math.max(1, scaled) * 2);
  const closest = Math.round(scaled + (mode === 'nearest' ? tolerance : 0));
  if (!Number.isSafeInteger(closest)) throw new Error('Значение слишком велико для шага этого инструмента.');
  const effectivelyWhole = Math.abs(scaled - closest) <= tolerance;
  const units = mode === 'nearest' || effectivelyWhole ? closest : Math.floor(scaled);
  return Number((units * step).toFixed(Math.min(100, decimalPlaces(step))));
}

function validTimestamp(timestamp: number): boolean {
  return Number.isSafeInteger(timestamp) && timestamp >= 0 && timestamp <= 8.64e15;
}

export function normalizePositionAnchors(kind: PositionKind, anchors: readonly Anchor[], spec: PositionSpec): Anchor[] {
  return checkedAnchors(kind,anchors,spec);
}

function checkedAnchors(kind:PositionKind, anchors:readonly Anchor[], spec?:PositionSpec):Anchor[] {
  const [start, stop, target, end] = anchors;
  if (anchors.length !== 4 || !start || !stop || !target || !end) throw new Error('Для позиции нужны четыре опорные точки.');
  if (!validTimestamp(start.timestamp) || !validTimestamp(end.timestamp) || end.timestamp <= start.timestamp) {
    throw new Error('Конец позиции должен быть позже её начала.');
  }
  if (spec && !positive(spec.tickSize)) throw new Error('Шаг цены инструмента должен быть больше нуля.');
  if (![start.value, stop.value, target.value].every(positive)) throw new Error('Цены входа, стопа и цели должны быть больше нуля.');
  const [entryPrice, stopPrice, targetPrice] = [start, stop, target].map(({ value }) => spec ? incrementRound(value, spec.tickSize, 'nearest') : value);
  if (![entryPrice, stopPrice, targetPrice].every(positive)) throw new Error('Цена не может быть меньше одного шага цены инструмента.');
  const long = kind === 'longPosition';
  if (long ? stopPrice >= entryPrice : stopPrice <= entryPrice) {
    throw new Error(`Стоп-цена должна быть ${long ? 'ниже' : 'выше'} цены входа.`);
  }
  if (long ? targetPrice <= entryPrice : targetPrice >= entryPrice) {
    throw new Error(`Цель должна быть ${long ? 'выше' : 'ниже'} цены входа.`);
  }
  return [
    { timestamp: start.timestamp, value: entryPrice },
    { timestamp: start.timestamp, value: stopPrice },
    { timestamp: start.timestamp, value: targetPrice },
    { timestamp: end.timestamp, value: entryPrice }
  ];
}

function validateSettings(settings:PositionSettings) {
  if (!settings || !positive(settings.accountBalance)) throw new Error('Баланс счёта должен быть больше нуля.');
  if (settings.riskMode !== 'percent' && settings.riskMode !== 'fixed') throw new Error('Укажите риск в процентах или фиксированной суммой.');
  if (!positive(settings.riskPercent) || settings.riskPercent > 100) throw new Error('Процент риска должен быть больше 0 и не выше 100.');
  if (!positive(settings.riskAmount)) throw new Error('Фиксированная сумма риска должна быть больше нуля.');
  if (settings.sizingMode !== 'manual' && settings.sizingMode !== 'risk') throw new Error('Задайте количество вручную или выберите расчёт по риску.');
  if (!positive(settings.manualQuantity)) throw new Error('Количество должно быть больше нуля.');
  if (!Number.isFinite(settings.feePercent) || settings.feePercent < 0 || settings.feePercent > 100) {
    throw new Error('Комиссия за исполнение должна составлять от 0 до 100 %.');
  }

}

export function validateStoredPosition(kind:PositionKind, anchors:readonly Anchor[], settings:PositionSettings) {
  validateSettings(settings);
  const checked=checkedAnchors(kind,anchors);
  if(checked.some((a,i)=>a.timestamp!==anchors[i].timestamp || a.value!==anchors[i].value)) throw Error('Invalid stored position.');
}

export function calculatePosition(kind: PositionKind, anchors: readonly Anchor[], settings: PositionSettings, spec: PositionSpec) {
  const [entry, stop, target] = normalizePositionAnchors(kind, anchors, spec).map(anchor => anchor.value);
  if (!positive(spec.quantityStep) || !positive(spec.multiplier)) throw new Error('Шаг количества и множитель должны быть больше нуля.');
  validateSettings(settings);
  const riskBudget = settings.riskMode === 'fixed' ? settings.riskAmount : settings.accountBalance * (settings.riskPercent / 100);
  const { multiplier } = spec;
  const riskPerUnit = Math.abs(entry - stop) * multiplier;
  const rewardPerUnit = Math.abs(target - entry) * multiplier;
  const feeRate = settings.feePercent / 100;
  const stopFeePerUnit = (entry * feeRate + stop * feeRate) * multiplier;
  const targetFeePerUnit = (entry * feeRate + target * feeRate) * multiplier;
  const estimatedQuantity = settings.sizingMode === 'manual' ? settings.manualQuantity : riskBudget / (riskPerUnit + stopFeePerUnit);
  const quantity = incrementRound(estimatedQuantity, spec.quantityStep, 'down');
  if (quantity <= 0) throw new Error('Рассчитанный размер позиции меньше шага количества инструмента.');
  const grossRisk = quantity * riskPerUnit;
  const grossProfit = quantity * rewardPerUnit;
  const stopFees = quantity * stopFeePerUnit;
  const targetFees = quantity * targetFeePerUnit;
  const monetaryRisk = grossRisk + stopFees;
  const netProfit = grossProfit - targetFees;
  const rewardToRisk = netProfit / monetaryRisk;
  const grossRewardToRisk = rewardPerUnit / riskPerUnit;
  if (![quantity, grossRisk, grossProfit, stopFees, targetFees, monetaryRisk, netProfit, rewardToRisk, grossRewardToRisk].every(Number.isFinite)) {
    throw new Error('Результат расчёта позиции выходит за допустимые пределы.');
  }
  return { quantity, riskBudget, monetaryRisk, grossRisk, grossProfit, netProfit, rewardToRisk, grossRewardToRisk, stopFees, targetFees };
}

type PositionBar = { timestamp: number; open: number; high: number; low: number; close: number };
export type PositionMark = Anchor & { enteredAt: number; state: 'open' | 'stop' | 'target' };

export function positionMark(kind: PositionKind, anchors: readonly Anchor[], bars: readonly PositionBar[]): PositionMark | undefined {
  const [entry, stop, target, end] = anchors;
  if (anchors.length !== 4 || end.timestamp <= entry.timestamp) return;
  const direction = kind === 'longPosition' ? 1 : -1;
  if (![entry.value, stop.value, target.value].every(positive) || (stop.value - entry.value) * direction >= 0 ||
      (target.value - entry.value) * direction <= 0) return;
  let low = 0, high = bars.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (bars[mid].timestamp < entry.timestamp) low = mid + 1;
    else high = mid;
  }
  let enteredAt: number | undefined;
  let latest: PositionBar | undefined;
  for (let index = low; index < bars.length; index++) {
    const bar = bars[index];
    if (bar.timestamp > end.timestamp) break;
    const entering = enteredAt === undefined;
    if (enteredAt === undefined) {
      if (bar.low > entry.value || bar.high < entry.value) continue;
      enteredAt = bar.timestamp;
    }
    const openingSide = (bar.open - entry.value) * direction;
    const touchesStop = kind === 'longPosition' ? bar.low <= stop.value : bar.high >= stop.value;
    const touchesTarget = kind === 'longPosition' ? bar.high >= target.value : bar.low <= target.value;
    // On the entry candle, only infer a hit when the opening side establishes that entry came first.
    // Once entry is established, prefer the stop when OHLC cannot order two exits on the same candle.
    if (touchesStop && (!entering || openingSide >= 0)) return { timestamp: bar.timestamp, value: stop.value, enteredAt, state: 'stop' };
    if (touchesTarget && (!entering || openingSide <= 0)) return { timestamp: bar.timestamp, value: target.value, enteredAt, state: 'target' };
    if (positive(bar.close)) latest=bar;
  }
  if(latest && enteredAt!==undefined)return {timestamp:latest.timestamp,value:latest.close,enteredAt,state:'open'};
}
