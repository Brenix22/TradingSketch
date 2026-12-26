import type { DrawingKind, SymbolName } from './model.ts';
import { addedDrawings, isAddedDrawing, type AddedDrawing } from './drawing-catalog.ts';

// Each tool has its own silhouette and editable anchor points.
const tools: Record<Exclude<DrawingKind, AddedDrawing>, [string, number[][]]> = {
  longPosition: ['M4 5h17M4 12h12M4 19h17m-3-10v6m-2-4 2-2 2 2', [[4,5],[4,19]]],
  shortPosition: ['M4 5h17M4 12h12M4 19h17m-3-10v6m-2-2 2 2 2-2', [[4,5],[4,19]]],
  horizontalRay: ['M5 12h17', [[5,12]]],
  level: ['M2 12h20', [[12,12]]],
  parallelChannel: ['M3 15 16 3M8 21 21 9', [[3,15],[16,3],[8,21]]],
  zone: ['M4 5h16v14H4z', [[4,5],[20,5],[20,19],[4,19]]],
  verticalLine: ['M12 2v20', [[12,12]]],
  crossLine: ['M12 2v20M2 12h20', [[12,12]]],
  fibRetracement: ['M3 5h18M3 10h13M3 14h17M3 19h18', [[3,5],[21,19]]],
  fibExtension: ['M3 18 9 8l5 5 6-9M10 18h12M15 10h7', [[3,18],[9,8],[14,13]]],
  fibChannel: ['M2 15 16 3M4 19 18 7M8 21 22 9', [[2,15],[16,3]]],
  path: ['M3 17 8 9l6 6 7-11', [[3,17],[8,9],[14,15],[21,4]]],
  marker: ['M3 17c3 0 3-10 7-10s1 10 5 10c2 0 4-4 6-7', []],
  arrow: ['M3 19 20 4m-7 0h7v7', [[3,19]]],
  trend: ['M3 20 21 4', [[3,20],[21,4]]],
  note: ['M4 7V4h16v3M12 5v15m-4 0h8', []]
};

export function toolIcon(kind: DrawingKind): string {
  const [path, anchors] = isAddedDrawing(kind) ? [addedDrawings[kind][4], []] : tools[kind];
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/>${anchors.map(([x,y]) => `<circle cx="${x}" cy="${y}" r="1.65" fill="var(--raised)"/>`).join('')}</svg>`;
}

const actions = {
  plus:'M3 12h18M12 3v18', minus:'M3 12h18', moveRight:'M2 12h19m-7-7 7 7-7 7',
  flag:'M5 22V3h8l2 2h6l-3 5 3 5h-7l-2-2H5',
  folder: 'M3 7V5h6l2 2h10v12H3zM3 10h18',
  folderAdd: 'M20 10V7h-9L9 5H3v14h10M18 12v8m-4-4h8',
  chevron: 'm10 7 5 5-5 5',
  eye: 'M2 12c3-4 6-6 10-6s7 2 10 6c-3 4-6 6-10 6s-7-2-10-6zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'm3 3 18 18M10 6c4-1 8 1 12 6-1 2-3 3-4 4M6 7c-2 1-3 3-4 5 4 5 8 7 13 5M10 10a3 3 0 0 0 4 4',
  lock: 'M6 10h12v10H6zM8 10V7a4 4 0 0 1 8 0v3m-4 4v2',
  unlock: 'M6 10h12v10H6zM8 10V7a4 4 0 0 1 8 0m-4 7v2',
  trash: 'M4 7h16m-10 0V4h4v3M6 7l1 13h10l1-13m-8 4v5m4-5v5',
  edit: 'm4 17-1 4 4-1L20 7l-3-3zM15 6l3 3',
  settings: 'm7 4-4 8 4 8h10l4-8-4-8zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  copy: 'M9 9h11v12H9zM15 6V3H4v13h2',
  layers: 'm3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5',
  flip: 'M3 12h18M8 9V3m-3 3 3-3 3 3m5 9v6m-3-3 3 3 3-3',
  paste: 'M9 5H5v16h14V5h-4M9 3h6v4H9zM8 12h8m-8 4h8',
  reset: 'M4 9a8 8 0 1 1 0 6M4 4v5h5',
  ruler: 'm3 15 12-12 6 6L9 21zM6 12l2 2m1-5 2 2m1-5 2 2m1-5 2 2',
  alert: 'M4 5l4-3m8 0 4 3M6 15a7 7 0 1 1 11 2m-5-9v4l2 2m5 1v6m-3-3h6',
  vertical: 'M12 3v18M5 9v6m14-6v6',
  table: 'M3 5h18v14H3zM3 10h18m-18 5h18M10 5v14',
  indicator: 'm3 16 6-7 5 4 7-6',
  chart: 'M6 3v3m-2 0h4v10H4zm2 10v4m6-16v8m-2 0h4v6h-4zm2 6v3m6-17v2m-2 0h4v7h-4zm2 7v5'
} as const;
export type ActionIcon = keyof typeof actions;

export function actionIcon(icon: ActionIcon): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="${actions[icon]}"/></svg>`;
}

const badges: Record<SymbolName, string> = {
  BTCUSDT: '<text x="12" y="17" text-anchor="middle" fill="white" font-family="Segoe UI Symbol,sans-serif" font-weight="bold" font-size="16">₿</text>',
  ETHUSDT: '<path fill="#eff1ff" d="m12 3-6 9 6 3z"/><path fill="#9daeed" d="m12 3 6 9-6 3z"/><path fill="#c7cffa" d="m6 14 6 7 6-7-6 3z"/>',
  SOLUSDT: '<path fill="#7ae2bb" d="m6 6 13 0-3 3H3z"/><path fill="#83a8e9" d="M4 11h13l3 3H7z"/><path fill="#a480db" d="M7 16h13l-3 3H4z"/>',
  SPYUSDT: '<text x="12" y="17" text-anchor="middle" fill="#185546" font-family="sans-serif" font-weight="bold" font-size="14">S</text>',
  CLUSDT: '<path fill="#f0f2f4" d="M12 3c-2 4-6 7-6 11a6 6 0 0 0 12 0c0-4-4-7-6-11Z"/>'
};
export function instrumentBadge(symbol: SymbolName): string {
  const mark = badges[symbol] ?? '<path fill="none" stroke="currentColor" stroke-width="1.6" d="m12 4 8 5v7l-8 4-8-4V9zM4 9l8 5 8-5m-8 5v6"/>';
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${mark}</svg>`;
}
