import { isSpotSource, isSpotSymbol, SOURCES, type Instrument } from './model.ts';

export type SyncRecords = Record<string, string>;
export type SyncSnapshot = { revision: number; records: SyncRecords };
export type SyncProfile = { id: string; email: string };
export interface SyncTransport {
  profile(): Promise<SyncProfile | null>;
  download(account: string): Promise<SyncSnapshot>;
  upload(account: string, snapshot: SyncSnapshot): Promise<SyncSnapshot | null>;
  openLogin(): Promise<void>;
  claim?(code: string): Promise<void>;
  logout(): Promise<void>;
}

const sharedPreferences = new Set([
  'named-workspaces-v1','workspace-chart-tabs','chart-appearance','chart-presets-v1',
  'drawing-templates-v1','drawing-favorites','drawing-snap','drawing-group-tools','watchlist-membership','watchlist-display',
  'watchlist-contracts','interval-favorites','interval-grid','analogue-study-library-v1',
  'study-favorites','chart-indicators','spot-market-selections','chart-type','show-ma-20',
  'watch-sort-direction','watch-sort-field','workspace-viewports-v1','alert-sound','alert-volume'
]);
const preferencePrefixes = ['object-tree:','drawing-default:','drawing-last:','indicator-default:','watchlist-flag-'];
export function syncedPreference(key: string) {
  return sharedPreferences.has(key) || preferencePrefixes.some(prefix => key.startsWith(prefix));
}

export function drawingSyncKey(instrument: Instrument, id: string) {
  return 'drawing/' + instrument + '/' + encodeURIComponent(id);
}

export function parseDrawingSyncKey(key: string): [Instrument, string] | undefined {
  const [, instrument, encoded] = /^drawing\/([^/]+)\/([^/]+)$/.exec(key) ?? [];
  if (!instrument || !encoded) return;
  const [venue,symbol] = instrument.split(':');
  if (!(SOURCES as readonly string[]).includes(venue) || instrument !== venue+':'+symbol ||
      !(isSpotSource(venue) ? isSpotSymbol(symbol) : /^[\p{L}\p{N}]{1,48}USDT$/u.test(symbol ?? ''))) return;
  try {
    const id = decodeURIComponent(encoded);
    if (id.length >= 1 && id.length <= 80 && drawingSyncKey(instrument as Instrument,id) === key) {
      return [instrument as Instrument,id];
    }
  } catch { /* Invalid imported key. */ }
}

export function validateSyncSnapshot(input: unknown): SyncSnapshot {
  const candidate = input as Partial<SyncSnapshot> | null;
  if (!candidate || !Number.isSafeInteger(candidate.revision) || candidate.revision! < 0 ||
      typeof candidate.records !== 'object' || !candidate.records || Array.isArray(candidate.records)) {
    throw Error('Некорректная версия данных синхронизации.');
  }
  const records = Object.create(null) as SyncRecords;
  for (const [key,value] of Object.entries(candidate.records)) {
    if (key.length > 420 || typeof value !== 'string' ||
        !(key.startsWith('pref/') ? syncedPreference(key.slice(5)) : parseDrawingSyncKey(key))) {
      throw Error('Некорректная запись синхронизации.');
    }
    if (key.startsWith('drawing/')) {
      const drawing = JSON.parse(value);
      if (!drawing || drawing.id !== parseDrawingSyncKey(key)?.[1]) throw Error('Некорректный идентификатор рисунка.');
    }
    records[key] = value;
  }
  return { revision:candidate.revision!, records };
}

export function mergeSyncRecords(base: SyncRecords, local: SyncRecords, remote: SyncRecords, choose?: 'local' | 'remote') {
  const records = Object.create(null) as SyncRecords;
  const conflicts: string[] = [];
  for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
    const previous = base[key], device = local[key], cloud = remote[key];
    const changedHere = device !== previous;
    const changedThere = cloud !== previous;
    if (changedHere && changedThere && device !== cloud) conflicts.push(key);
    const value = changedHere && (!changedThere || choose !== 'remote') ? device : cloud;
    if (value !== undefined) records[key] = value;
  }
  return { records, conflicts };
}

export function syncChanges(from: SyncRecords, to: SyncRecords): string[] {
  return [...new Set([...Object.keys(from),...Object.keys(to)])].filter(key=>from[key]!==to[key]);
}
