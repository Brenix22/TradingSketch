import { openDialog } from './input-focus.mts';
import { translate as uiText } from './i18n.ts';
const sections = [
  [uiText('График'), [
    [uiText('Скачать изображение графика в PNG'), 'Ctrl+Alt+S', 'снимок скриншот snapshot'],
    [uiText('Копировать изображение графика'), 'Ctrl+Shift+S', 'снимок скриншот snapshot'],
    [uiText('Добавить оповещение по цене'), 'Alt+A', 'алерт alert'],
    [uiText('Сбросить вид графика'), 'Alt+R', 'reset view'],
    [uiText('Приблизить или отдалить график'), 'Ctrl+↑ / Ctrl+↓', 'zoom'],
    [uiText('Сдвинуть график влево или вправо'), 'Ctrl+← / Ctrl+→', 'pan scroll'],
    [uiText('Вернуться к последней свече'), uiText('Кнопка «К последней»'), 'latest return to live'],
    [uiText('Открыть поиск инструмента'), uiText('Буква'), 'symbol market search'],
    [uiText('Открыть выбор интервала'), uiText('Цифра'), 'interval timeframe таймфрейм']
  ]],
  [uiText('Рисование'), [
    [uiText('Линейка'), uiText('Shift + клик по графику'), 'ruler measure измерение'],
    [uiText('Прямоугольник'), 'Alt+Shift+R', 'rectangle zone зона'],
    [uiText('Коррекция Фибоначчи'), 'Alt+F', 'fibonacci retracement fib'],
    [uiText('Линия тренда'), 'Alt+T', 'trend line'],
    [uiText('Горизонтальная линия'), 'Alt+H', 'horizontal line'],
    [uiText('Вертикальная линия'), 'Alt+V', 'vertical line'],
    [uiText('Временно включить сильный магнит'), uiText('Удерживать Ctrl'), 'magnet snap привязка'],
    [uiText('Выйти из инструмента рисования'), 'Esc', 'escape cancel'],
    [uiText('Отменить действие'), 'Ctrl+Z', 'undo отмена'],
    [uiText('Повторить действие'), 'Ctrl+Y / Ctrl+Shift+Z', 'redo'],
    [uiText('Дублировать выбранный рисунок'), 'Ctrl+D', 'duplicate copy'],
    [uiText('Удалить выбранный рисунок'), 'Delete', 'delete remove'],
    [uiText('Показать или скрыть все рисунки'), 'Ctrl+Alt+H', 'hide show drawings'],
    [uiText('Переименовать в дереве объектов'), 'F2', 'object tree rename']
  ]],
  [uiText('Вкладки и список котировок'), [
    [uiText('Открыть новую вкладку графика'), 'Ctrl+T', 'new tab'],
    [uiText('Закрыть текущую вкладку'), 'Ctrl+W', 'close tab'],
    [uiText('Следующий инструмент списка'), uiText('↓ / Пробел'), 'watchlist next arrow down space'],
    [uiText('Предыдущий инструмент списка'), uiText('↑ / Shift+Пробел'), 'watchlist previous arrow up']
  ]]
] as const;

const normalize = (text: string) => text.toLowerCase().replaceAll('ё', 'е');

export function mountChartShortcuts(): void {
  const dialog = document.querySelector<HTMLDialogElement>('#chart-shortcuts')!;
  const button = document.querySelector<HTMLButtonElement>('#chart-shortcuts-button')!;
  const input = document.querySelector<HTMLInputElement>('#chart-shortcuts-search')!;
  const results = document.querySelector('#chart-shortcuts-results')!;
  const empty = document.querySelector<HTMLElement>('#chart-shortcuts-empty')!;
  let priorFocus: HTMLElement | null = null;

  const groups = sections.map(([title, shortcuts]) => {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    const list = document.createElement('dl');
    const entries = shortcuts.map(([action, keys, keywords]) => {
      const row = document.createElement('div');
      const term = document.createElement('dt');
      const value = document.createElement('dd');
      term.textContent = action;
      value.textContent = keys;
      row.append(term, value);
      list.append(row);
      return { row, query: normalize(`${action} ${keys} ${keywords}`) };
    });
    section.append(heading, list);
    results.append(section);
    return { section, entries };
  });

  function filter(): void {
    const terms = normalize(input.value).split(/[\s+]+/).filter(Boolean);
    for (const { section, entries } of groups) {
      for (const { row, query } of entries) row.hidden = !terms.every(term => query.includes(term));
      section.hidden = entries.every(({ row }) => row.hidden);
    }
    empty.hidden = groups.some(({ section }) => !section.hidden);
    results.scrollTop = 0;
  }

  function open(): void {
    if (dialog.open) return;
    priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    input.value = '';
    filter();
    openDialog(dialog);
  }

  button.addEventListener('click', open);
  input.addEventListener('input', filter);
  dialog.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    dialog.close();
  });
  dialog.addEventListener('close', () => {
    priorFocus?.focus({ preventScroll: true });
    priorFocus = null;
  });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.key !== '?' || event.ctrlKey || event.altKey || event.metaKey ||
        document.querySelector('dialog[open], :popover-open, #workspace-sidebar[aria-modal="true"]') ||
        (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]'))) return;
    event.preventDefault();
    open();
  });
}
