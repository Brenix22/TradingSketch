import { drawingGroups, type DrawingGroup } from './drawing-catalog.ts';
import { DRAWING_TOOLS } from './drawing-tools.ts';
import type { DrawingKind } from './model.ts';

export const defaultGroupTools = {
  lines:'trend', fib:'fibRetracement', patterns:'xabcdPattern',
  measure:'datePriceRange', shapes:'zone', notes:'note'
} as const satisfies Record<DrawingGroup,DrawingKind>;

const groupById = new Map(DRAWING_TOOLS.map(tool=>[tool.id,tool.group]));

export function toolGroup(kind: DrawingKind) {
  return groupById.get(kind);
}

export function readGroupTools(raw: string | null): Record<DrawingGroup,DrawingKind> {
  const result: Record<DrawingGroup,DrawingKind> = {...defaultGroupTools};
  if (!raw) return result;
  try {
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return result;
    for (const group of Object.keys(drawingGroups) as DrawingGroup[]) {
      const id = (saved as Record<string,DrawingKind>)[group];
      if (groupById.get(id) === group) result[group] = id;
    }
  } catch { /* Start with the category defaults when an old profile has an invalid value. */ }
  return result;
}

export function toolSection(kind: DrawingKind): string | undefined {
  if (['trend','arrow','ray','extendedLine','infoLine','trendAngle','horizontalRay','level','verticalLine','crossLine'].includes(kind)) return 'Линии';
  if (['parallelChannel','regressionTrend','disjointChannel','flatChannel'].includes(kind)) return 'Каналы';
  if (['pitchfork','schiffPitchfork','modifiedSchiff','insidePitchfork'].includes(kind)) return 'Вилы';
  if (toolGroup(kind) === 'fib') return kind.startsWith('gann') ? 'Ганн' : 'Фибоначчи';
  if (toolGroup(kind) === 'patterns') {
    return kind.startsWith('elliott') ? 'Волны Эллиотта' :
      ['cyclicLines','timeCycles','sineLine'].includes(kind) ? 'Циклический анализ' : 'Графические паттерны';
  }
  if (toolGroup(kind) === 'measure') {
    return ['fixedVolume','anchoredVolume','anchoredVwap'].includes(kind) ? 'Объём' :
      ['priceRange','dateRange','datePriceRange'].includes(kind) ? 'Измерение' : 'Прогноз';
  }
  if (toolGroup(kind) === 'shapes') {
    return ['marker','brush','highlighter'].includes(kind) ? 'Кисти' :
      ['arrowUp','arrowDown','arrowLeft','arrowRight','arrowMarker'].includes(kind) ? 'Стрелки' : 'Фигуры';
  }
}
