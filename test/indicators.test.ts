import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIndicators } from '../src/indicators.mts';

test('IND-01 migrates the legacy MA toggle without losing the volume pane', () => {
  assert.deepEqual(normalizeIndicators(null, true).map(({ kind, length }) => [kind, length]), [['VOL', 0], ['MA', 20]]);
});

test('IND-02 keeps an intentionally empty indicator workspace empty', () => {
  assert.deepEqual(normalizeIndicators([], true), []);
});

test('IND-03 restores multiple averages with independent lengths and colors', () => {
  const stored = [
    { id: 'fast', kind: 'MA', length: 9, color: '#abcdef' },
    { id: 'slow', kind: 'MA', length: 200, color: '#123456' }
  ];
  assert.deepEqual(normalizeIndicators(stored), stored);
});

test('IND-04 normalizes invalid configuration and keeps independent volume panes', () => {
  const items = normalizeIndicators([
    { id: 'fast', kind: 'EMA', length: 900, color: 'x' },
    { id: 'drop', kind: 'price', length: 30 },
    { id: 'quick-ma', kind: 'RSI', length: 7 },
    { id: 'volume1', kind: 'VOL', length: 400 },
    { id: 'volume2', kind: 'VOL', length: 50 }
  ]);
  assert.deepEqual(items.map(({ id, length }) => [id, length]), [['fast', 20], ['volume1', 0], ['volume2', 0]]);
  assert.match(items[0].color, /^#[\da-f]{6}$/i);
});
