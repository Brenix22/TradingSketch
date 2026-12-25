import type { Series } from './model.ts';

export type HistoryDirection = 'undo' | 'redo';
type NavigationChange<T> = { before: T; after: T; order: number; gesture?: object };
const limit = 100;
let order = 0;

export function nextHistoryOrder(): number { return ++order; }

export function preferNavigation(direction: HistoryDirection, navigationOrder?: number, drawingOrder?: number): boolean {
  if (navigationOrder === undefined) return false;
  if (drawingOrder === undefined) return true;
  return direction === 'undo' ? navigationOrder > drawingOrder : navigationOrder < drawingOrder;
}

const sameSeries = (a: Series, b: Series) => a.instrument === b.instrument && a.interval === b.interval;
export function createNavigationHistory<T extends Series = Series>(samePosition: (a:T,b:T)=>boolean = sameSeries) {
  const histories = new Map<string, Record<HistoryDirection, NavigationChange<T>[]>>();

  function peek(tab: string | undefined, direction: HistoryDirection, current: Series): NavigationChange<T> | undefined {
    const step = tab ? histories.get(tab)?.[direction].at(-1) : undefined;
    return step && sameSeries(current, direction === 'undo' ? step.after : step.before) ? step : undefined;
  }

  return {
    record(tab: string, before: T, after: T, gesture?: object) {
      if (samePosition(before, after)) return;
      let history = histories.get(tab);
      if (!history) histories.set(tab, history = { undo: [], redo: [] });
      const last = history.undo.at(-1);
      if (gesture && gesture === last?.gesture && last.order === order && !history.redo.length) {
        last.after = after;
        if (samePosition(last.before, after)) history.undo.pop();
        return;
      }
      history.undo.push({ before, after, order: nextHistoryOrder(), gesture });
      if (history.undo.length > limit) history.undo.shift();
      history.redo.length = 0;
    },
    order(tab: string | undefined, direction: HistoryDirection, current: Series) {
      return peek(tab, direction, current)?.order;
    },
    replay(tab: string | undefined, direction: HistoryDirection, current: Series): T | undefined {
      const history = tab ? histories.get(tab) : undefined;
      const step = peek(tab, direction, current);
      if (!history || !step) return;
      history[direction].pop();
      history[direction === 'undo' ? 'redo' : 'undo'].push(step);
      return direction === 'undo' ? step.before : step.after;
    },
    clearRedo(tab: string | undefined) {
      const history = tab ? histories.get(tab) : undefined;
      if (history) history.redo.length = 0;
    },
    forget(tab: string) { histories.delete(tab); }
  };
}
