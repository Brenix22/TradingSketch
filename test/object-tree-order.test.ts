import assert from 'node:assert/strict';
import { test } from 'node:test';
import { displayRootOrder, insertRootRows, normalizeFolderName, treeScrollSpeed, type TreeRoot } from '../src/object-tree-order.mts';

const volume = 'indicator:volume-bars';
const average = 'indicator:quick-ma';
const first = 'folder:group-1';
const second = 'folder:group-2';
const drawing = 'drawing:line';
const defaults: TreeRoot[] = [volume, average, second, first, drawing];

test('dragging a study across a drawing, another study and a folder preserves their relative order', () => {
  const bottom = insertRootRows([], defaults, [average], { key: drawing, edge: 'after' });
  assert.deepEqual(bottom, [volume, second, first, drawing, average]);
  const top = insertRootRows(bottom, defaults, [average], { key: volume, edge: 'before' });
  assert.deepEqual(top, [average, volume, second, first, drawing]);
  const between = insertRootRows(top, defaults, [average], { key: first, edge: 'before' });
  assert.deepEqual(displayRootOrder(between, defaults), [volume, second, average, first, drawing]);
});

test('legacy layout keeps its group and root drawing order alongside the existing indicators', () => {
  assert.deepEqual(displayRootOrder([], defaults), defaults);
  assert.deepEqual(displayRootOrder([second, second, 'folder:removed', first], defaults),
    [second, first, volume, average, drawing]);
});

test('a folder can move between indicator rows and then below another folder', () => {
  const firstDrop = insertRootRows([], defaults, [first], { key: average, edge: 'before' });
  assert.deepEqual(firstDrop, [volume, first, average, second, drawing]);
  assert.deepEqual(insertRootRows(firstDrop, defaults, [first], { key: second, edge: 'after' }),
    [volume, average, second, first, drawing]);
});

test('a temporarily absent indicator and an undoable group retain their positions', () => {
  const saved = [volume, second, average, first, drawing] as const;
  const current = [volume, second, drawing] as const;
  const next = insertRootRows(saved, current, [second], { key: drawing, edge: 'after' });
  assert.deepEqual(displayRootOrder(next, defaults), [volume, average, first, drawing, second]);
});

test('dropping on a moved row preserves order and dropping at the end preserves relative order', () => {
  assert.deepEqual(insertRootRows(defaults, defaults, [first], { key: first, edge: 'before' }), defaults);
  assert.deepEqual(insertRootRows([], defaults, [second, first]), [volume, average, drawing, second, first]);
});

test('folder names trim padding and retain the prior name when submitted blank', () => {
  assert.equal(normalizeFolderName('  Hello   ', 'Group 2'), 'Hello');
  assert.equal(normalizeFolderName('   ', 'Group 2'), 'Group 2');
});

test('drag scroll starts below the sticky toolbar, accelerates and reverses symmetrically', () => {
  const speed = (y:number) => treeScrollSpeed(y, 100, 500);
  assert.ok(speed(100) < speed(120) && speed(120) < speed(140) && speed(140) < 0);
  assert.equal(speed(300), 0);
  assert.equal(speed(120), -speed(480));
  assert.equal(speed(500), -speed(100));
});

test('drag scroll stops outside the viewport and leaves a neutral area in short trees', () => {
  for (const y of [10, 99, 130, 161]) assert.equal(treeScrollSpeed(y, 100, 160), 0);
  assert.equal(treeScrollSpeed(5, 5, 5), 0);
});
