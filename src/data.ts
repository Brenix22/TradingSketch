import { DatabaseSync } from 'node:sqlite';
import { isInterval, isContractInfo, isSpotMarket, type Bar, type CandleKey, type ContractInfo, type Drawing, type DrawingBatch, type Instrument, type Interval, type SpotMarket, type SpotSource } from './model.ts';
export * from './candles.ts';
import { drawingRecord } from './drawing-record.ts';

export class MarketStore {
  private db: DatabaseSync;
  private readonly readBars;
  private readonly writeBar;
  private readonly readIntervals;
  private readonly writeDrawing;
  private readonly deleteDrawing;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS contracts (
        symbol TEXT PRIMARY KEY, name TEXT NOT NULL, start INTEGER NOT NULL, tickSize REAL NOT NULL,
        quantityStep REAL NOT NULL, active INTEGER NOT NULL
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS candles (
        instrument TEXT NOT NULL, interval TEXT NOT NULL, timestamp INTEGER NOT NULL,
        open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL, volume REAL NOT NULL,
        PRIMARY KEY (instrument, interval, timestamp)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS drawings (
        instrument TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
        PRIMARY KEY (instrument, id)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS history_progress (
        instrument TEXT NOT NULL, interval TEXT NOT NULL, boundary INTEGER NOT NULL, done INTEGER NOT NULL,
        PRIMARY KEY (instrument, interval)
      ) WITHOUT ROWID;
    `);
    // Cache statements per connection, never data. Live ticks, paging and
    // batch edits repeatedly execute the same SQL with different bindings.
    this.readBars = this.db.prepare(`
      SELECT timestamp, open, high, low, close, volume FROM candles
      WHERE instrument = ? AND interval = ? AND timestamp < ?
      ORDER BY timestamp DESC LIMIT ?`);
    this.readBars.setReturnArrays(true);
    this.writeBar = this.db.prepare(`
      INSERT INTO candles VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET open=excluded.open, high=excluded.high, low=excluded.low,
        close=excluded.close, volume=excluded.volume`);
    // Seek once per distinct interval using the existing primary key. A
    // SELECT DISTINCT otherwise visits every imported candle for this symbol.
    this.readIntervals = this.db.prepare(`
      WITH RECURSIVE names(current) AS (
        SELECT MIN(interval) FROM candles WHERE instrument = ?
        UNION ALL
        SELECT (SELECT MIN(interval) FROM candles WHERE instrument = ? AND interval > current)
        FROM names WHERE current IS NOT NULL
      )
      SELECT current AS interval FROM names WHERE current IS NOT NULL`);
    this.writeDrawing = this.db.prepare(
      'INSERT INTO drawings VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET payload=excluded.payload');
    this.deleteDrawing = this.db.prepare('DELETE FROM drawings WHERE instrument = ? AND id = ?');
  }

  contracts(activeOnly = false): ContractInfo[] {
    return this.db.prepare('SELECT symbol, name, start, tickSize, quantityStep FROM contracts WHERE active OR ?')
      .all(Number(!activeOnly)).flatMap(row => isContractInfo(row) ? [row] : []);
  }

  putContracts(items: readonly ContractInfo[]): void {
    const statement = this.db.prepare('INSERT OR REPLACE INTO contracts (symbol,name,start,tickSize,quantityStep,active) VALUES (?,?,?,?,?,1)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.exec("UPDATE contracts SET active=0 WHERE instr(symbol, ':') = 0");
      for (const item of items) statement.run(item.symbol, item.name, item.start, item.tickSize, item.quantityStep);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  spotMarkets(source: SpotSource, activeOnly = false): SpotMarket[] {
    return this.db.prepare('SELECT symbol AS instrument, name, tickSize, quantityStep FROM contracts WHERE symbol LIKE ? AND (active OR ?)')
      .all(source+':%',Number(!activeOnly)).flatMap(row => isSpotMarket(row) ? [row] : []);
  }

  putSpotMarkets(source: SpotSource, items: readonly SpotMarket[]): void {
    const write = this.db.prepare('INSERT OR REPLACE INTO contracts (symbol,name,start,tickSize,quantityStep,active) VALUES (?,?,0,?,?,1)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE contracts SET active=0 WHERE symbol LIKE ?').run(source+':%');
      for (const item of items) write.run(item.instrument,item.name,item.tickSize,item.quantityStep);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  putBars(instrument: CandleKey, interval: Interval, bars: readonly Bar[]): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const { timestamp, open, high, low, close, volume } of bars) {
        this.writeBar.run(instrument, interval, timestamp, open, high, low, close, volume);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  storedIntervals(instrument:CandleKey):Interval[] {
    return this.readIntervals.all(instrument,instrument).map(row=>row.interval).filter(isInterval);
  }

  bars(instrument: CandleKey, interval: Interval, limit?: number, before?: number): Bar[] {
    // node:sqlite's types do not reflect setReturnArrays. Materialize plain
    // Bar objects in chronological order without cloning SQLite dictionaries.
    const rows = this.readBars.all(instrument, interval, before ?? Number.MAX_SAFE_INTEGER, limit ?? -1) as unknown as number[][];
    const result = new Array<Bar>(rows.length);
    for (let i=0;i<rows.length;i++) {
      const [timestamp,open,high,low,close,volume] = rows[rows.length-1-i];
      result[i] = { timestamp, open, high, low, close, volume };
    }
    return result;
  }

  saveDrawing(instrument: Instrument, drawing: Drawing): void {
    this.writeDrawing.run(instrument, drawing.id, drawingRecord(drawing));
  }

  drawings(instrument: Instrument): Drawing[] {
    return this.db.prepare('SELECT payload FROM drawings WHERE instrument = ? ORDER BY id')
      .all(instrument).map(row => JSON.parse(String(row.payload)) as Drawing);
  }

  drawingInstruments(): Instrument[] {
    return this.db.prepare('SELECT DISTINCT instrument FROM drawings ORDER BY instrument')
      .all().map(row => row.instrument as Instrument);
  }

  removeDrawing(instrument: Instrument, id: string): void {
    this.deleteDrawing.run(instrument, id);
  }

  applyDrawings(instrument: Instrument, { upserts, removals }: DrawingBatch): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of removals) this.removeDrawing(instrument, id);
      for (const drawing of upserts) this.saveDrawing(instrument, drawing);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  historyProgress(instrument: CandleKey, interval: Interval): { before: number; done: boolean } | undefined {
    const row = this.db.prepare('SELECT boundary, done FROM history_progress WHERE instrument = ? AND interval = ?')
      .get(instrument, interval);
    return row ? { before: Number(row.boundary), done: Boolean(row.done) } : undefined;
  }

  saveHistoryProgress(instrument: CandleKey, interval: Interval, before: number, done: boolean): void {
    this.db.prepare('INSERT INTO history_progress VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET boundary=excluded.boundary, done=excluded.done')
      .run(instrument, interval, before, Number(done));
  }

  close(): void { this.db.close(); }
}
