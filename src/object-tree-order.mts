export type TreeRoot = `${'folder' | 'drawing' | 'indicator'}:${string}`;
export type TreePlacement = { key: TreeRoot; edge: 'before' | 'after' };

// Signed CSS pixels per second. Keep a neutral middle even in a short panel.
export function treeScrollSpeed(y: number, top: number, bottom: number): number {
  const band = Math.min(60, (bottom - top) / 3);
  const distance = Math.min(y - top, bottom - y);
  if (distance < 0 || distance >= band) return 0;
  const depth = 1 - distance / band;
  return (y - top < band ? -1 : 1) * (120 * depth + 900 * depth * depth);
}

export function isTreeRoot(value: unknown): value is TreeRoot {
  return typeof value === 'string' && /^(folder|drawing|indicator):.+$/.test(value);
}

export function displayRootOrder(saved: readonly TreeRoot[], visible: readonly TreeRoot[]): TreeRoot[] {
  const keys = new Set(visible);
  return [...new Set([...saved, ...visible])].filter(key => keys.has(key));
}

export function insertRootRows(saved: readonly TreeRoot[], visible: readonly TreeRoot[],
  moved: readonly TreeRoot[], target?: TreePlacement): TreeRoot[] {
  // Keep the position of indicators on other tabs and groups that Undo can restore.
  const order = [...new Set([...saved, ...visible])];
  if (target && moved.includes(target.key)) return order;
  const rest = order.filter(key => !moved.includes(key));
  const index = target ? rest.indexOf(target.key) : -1;
  rest.splice(index < 0 ? rest.length : index + (target?.edge === 'after' ? 1 : 0), 0, ...moved);
  return rest;
}

export const folderNameLimit = 80;
export function normalizeFolderName(value: string, previous: string): string {
  return value.trim().slice(0, folderNameLimit).trimEnd() || previous;
}
