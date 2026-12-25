import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Instrument } from '../src/model.ts';
import { isWatchInstrument, moveWatchlistSymbol, normalizeWatchlist, readList, type ListState } from '../src/watchlists.mts';

const groups = [['binance:BTCUSDT', 'binance:ETHUSDT', 'binance:SOLUSDT'], ['binance:SPYUSDT', 'binance:CLUSDT']] as const;

test('watchlist defaults retain all active-market rows in the original groups', () => {
  assert.deepEqual(normalizeWatchlist(groups, null), { order: groups, visible: groups.flat() });
});

test('watchlist preference persists a custom order and filters duplicates or unsupported symbols', () => {
  assert.deepEqual(normalizeWatchlist(groups, {
    order: [['SOLUSDT', 'SOLUSDT', 'SPYUSDT', 'BTCUSDT'], ['CLUSDT']],
    visible: ['SOLUSDT', 'SOLUSDT', 'FAKE', 'CLUSDT']
  }), {
    order: [['binance:SOLUSDT', 'binance:BTCUSDT', 'binance:ETHUSDT'], ['binance:CLUSDT', 'binance:SPYUSDT']],
    visible: ['binance:SOLUSDT', 'binance:CLUSDT']
  });
});

test('watchlist allows saving an empty set and repairs unsupported storage', () => {
  assert.deepEqual(normalizeWatchlist(groups, { order: ['legacy'], visible: [] }), { order: groups, visible: [] });
  assert.deepEqual(normalizeWatchlist(groups, { order: ['legacy'], visible: 'wrong' }), { order: groups, visible: groups.flat() });
});

const watchlist = (): ListState => ({
  sections: [
    { id: 'coins', name: 'Криптовалюты', symbols: [...groups[0]] },
    { id: 'other', name: 'Индексы', symbols: [...groups[1]] },
    { id: 'empty', name: 'Пустой раздел', symbols: [] }
  ],
  visible: groups.flat()
});

test('watchlist reorders a row and moves it across sections without duplicates, including an empty section', () => {
  const original = watchlist();
  const reordered = moveWatchlistSymbol(original, 'binance:BTCUSDT', { section: 'coins', anchor: 'binance:SOLUSDT', after: true });
  assert.deepEqual(reordered.sections[0].symbols, ['binance:ETHUSDT', 'binance:SOLUSDT', 'binance:BTCUSDT']);
  const moved = moveWatchlistSymbol(reordered, 'binance:BTCUSDT', { section: 'other', anchor: 'binance:SPYUSDT' });
  assert.deepEqual(moved.sections[0].symbols, ['binance:ETHUSDT', 'binance:SOLUSDT']);
  assert.deepEqual(moved.sections[1].symbols, ['binance:BTCUSDT', 'binance:SPYUSDT', 'binance:CLUSDT']);
  const empty = moveWatchlistSymbol(moved, 'binance:BTCUSDT', { section: 'empty' });
  assert.deepEqual(empty.sections[2].symbols, ['binance:BTCUSDT']);
  assert.deepEqual(empty.visible, original.visible);
  assert.deepEqual(readList(original.sections, JSON.parse(JSON.stringify(empty))), empty);
  assert.deepEqual(original, watchlist());
});

test('watchlist manual order uses the displayed sorted neighbors and retains hidden rows', () => {
  const original = watchlist();
  original.visible = original.visible.filter(symbol => symbol !== 'binance:ETHUSDT');
  const displayed = new Map<string, Instrument[]>([
    ['coins', ['binance:SOLUSDT', 'binance:BTCUSDT']], ['other', ['binance:CLUSDT', 'binance:SPYUSDT']]
  ]);
  const moved = moveWatchlistSymbol(original, 'binance:SOLUSDT', { section: 'other', anchor: 'binance:CLUSDT', after: true }, displayed);
  assert.deepEqual(moved.sections[0].symbols, ['binance:ETHUSDT', 'binance:BTCUSDT']);
  assert.deepEqual(moved.sections[1].symbols, ['binance:CLUSDT', 'binance:SOLUSDT', 'binance:SPYUSDT']);
  assert.deepEqual(moved.visible, original.visible);
});

test('watchlist ignores a stale target, a self-drop and a drop for a hidden row', () => {
  const original = watchlist();
  original.visible = original.visible.filter(symbol => symbol !== 'binance:ETHUSDT');
  assert.equal(moveWatchlistSymbol(original, 'binance:BTCUSDT', { section: 'coins', anchor: 'binance:BTCUSDT' }), original);
  assert.equal(moveWatchlistSymbol(original, 'binance:BTCUSDT', { section: 'other', anchor: 'binance:SOLUSDT' }), original);
  assert.equal(moveWatchlistSymbol(original, 'binance:ETHUSDT', { section: 'empty' }), original);
});

test('watchlist upgrades legacy ticker rows to Futures and preserves mixed-market membership', () => {
  const legacy = {
    sections: [
      { id: 'coins', name: 'Основной', symbols: ['SOLUSDT', 'binance:SOLUSDT', 'binance-spot:SOLUSDT', 'unlisted:SOLUSDT', 'ETHUSDT'], collapsed: true },
      { id: 'other', name: 'Индексы', symbols: ['SPYUSDT', 'CLUSDT', 'bybit-spot:SOLUSDT'] },
      { id: 'empty', name: 'Пустой раздел', symbols: [] }
    ],
    visible: ['SOLUSDT', 'binance-spot:SOLUSDT', 'SPYUSDT', 'bybit-spot:SOLUSDT', 'FAKE']
  };
  const upgraded = readList([], legacy);
  assert.deepEqual(upgraded, {
    sections: [
      { id: 'coins', name: 'Основной', symbols: ['binance:SOLUSDT', 'binance-spot:SOLUSDT', 'binance:ETHUSDT'], collapsed: true },
      { id: 'other', name: 'Индексы', symbols: ['binance:SPYUSDT', 'binance:CLUSDT', 'bybit-spot:SOLUSDT'] },
      { id: 'empty', name: 'Пустой раздел', symbols: [] }
    ],
    visible: ['binance:SOLUSDT', 'binance-spot:SOLUSDT', 'binance:SPYUSDT', 'bybit-spot:SOLUSDT']
  });
  assert.deepEqual(readList([], JSON.parse(JSON.stringify(upgraded))), upgraded);
});

test('moving an exchange-specific row leaves same-ticker rows on other exchanges in place', () => {
  const original = watchlist();
  original.sections[0].symbols.push('binance-spot:SOLUSDT', 'bybit-spot:SOLUSDT');
  original.visible.push('binance-spot:SOLUSDT', 'bybit-spot:SOLUSDT');
  const moved = moveWatchlistSymbol(original, 'binance-spot:SOLUSDT', { section: 'other', anchor: 'binance:SPYUSDT' });
  assert.deepEqual(moved.sections[0].symbols, ['binance:BTCUSDT', 'binance:ETHUSDT', 'binance:SOLUSDT', 'bybit-spot:SOLUSDT']);
  assert.deepEqual(moved.sections[1].symbols, ['binance-spot:SOLUSDT', 'binance:SPYUSDT', 'binance:CLUSDT']);
  assert.deepEqual(moved.visible, original.visible);
});

test('watchlist validates exact market identities and restores explicit local rows', () => {
  assert.equal(isWatchInstrument('BTCUSDT'), false);
  assert.equal(isWatchInstrument('binance:BTCUSDT:extra'), false);
  assert.equal(isWatchInstrument('demo:BTCUSDT'), true);
  assert.equal(isWatchInstrument('import:BTCUSDT'), true);
  const local: ListState = {
    sections: [{ id: 'local', name: 'Локальные', symbols: ['demo:BTCUSDT', 'import:BTCUSDT'] }],
    visible: ['demo:BTCUSDT', 'import:BTCUSDT']
  };
  assert.deepEqual(readList([], local), local);
});
