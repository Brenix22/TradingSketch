import type { Backfill, Bar, CandleKey, ContractInfo, Drawing, DrawingBatch, Instrument, Interval, SpotMarket, SpotSource } from './model.ts';

type Result<T> = T | Promise<T>;

/** Writes complete on commit. Each series is keyed by market and interval. */
export interface MarketRepository {
  contracts(activeOnly?: boolean): Result<ContractInfo[]>;
  putContracts(items: readonly ContractInfo[]): Result<void>;
  spotMarkets(source: SpotSource, activeOnly?: boolean): Result<SpotMarket[]>;
  putSpotMarkets(source: SpotSource, items: readonly SpotMarket[]): Result<void>;
  bars(key: CandleKey, interval: Interval, limit?: number, before?: number): Result<Bar[]>;
  putBars(key: CandleKey, interval: Interval, bars: readonly Bar[]): Result<void>;
  storedIntervals(key: CandleKey): Result<Interval[]>;
  historyProgress(key: CandleKey, interval: Interval): Result<Backfill | undefined>;
  saveHistoryProgress(key: CandleKey, interval: Interval, before: number, done: boolean): Result<void>;
  drawings(instrument: Instrument): Result<Drawing[]>;
  drawingInstruments(): Result<Instrument[]>;
  saveDrawing(instrument: Instrument, drawing: Drawing): Result<void>;
  removeDrawing(instrument: Instrument, id: string): Result<void>;
  applyDrawings(instrument: Instrument, batch: DrawingBatch): Result<void>;
}
