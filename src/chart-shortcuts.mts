const sections = [
  ['График', [
    ['Скачать изображение графика в PNG', 'Ctrl+Alt+S', 'снимок скриншот snapshot'],
    ['Копировать изображение графика', 'Ctrl+Shift+S', 'снимок скриншот snapshot'],
    ['Добавить оповещение по цене', 'Alt+A', 'алерт alert'],
    ['Сбросить вид графика', 'Alt+R', 'reset view'],
    ['Приблизить или отдалить график', 'Ctrl+↑ / Ctrl+↓', 'zoom'],
    ['Сдвинуть график влево или вправо', 'Ctrl+← / Ctrl+→', 'pan scroll'],
    ['Вернуться к последней свече', 'Кнопка «К последней»', 'latest return to live'],
    ['Открыть поиск инструмента', 'Буква', 'symbol market search'],
    ['Открыть выбор интервала', 'Цифра', 'interval timeframe таймфрейм']
  ]],
  ['Рисование', [
    ['Линейка', 'Shift + клик по графику', 'ruler measure измерение'],
    ['Прямоугольник', 'Alt+Shift+R', 'rectangle zone зона'],
    ['Коррекция Фибоначчи', 'Alt+F', 'fibonacci retracement fib'],
    ['Линия тренда', 'Alt+T', 'trend line'],
    ['Горизонтальная линия', 'Alt+H', 'horizontal line'],
    ['Вертикальная линия', 'Alt+V', 'vertical line'],
    ['Временно включить сильный магнит', 'Удерживать Ctrl', 'magnet snap привязка'],
    ['Выйти из инструмента рисования', 'Esc', 'escape cancel'],
    ['Отменить действие', 'Ctrl+Z', 'undo отмена'],
    ['Повторить действие', 'Ctrl+Y / Ctrl+Shift+Z', 'redo'],
    ['Дублировать выбранный рисунок', 'Ctrl+D', 'duplicate copy'],
    ['Удалить выбранный рисунок', 'Delete', 'delete remove'],
    ['Показать или скрыть все рисунки', 'Ctrl+Alt+H', 'hide show drawings'],
    ['Переименовать в дереве объектов', 'F2', 'object tree rename']
  ]],
  ['Вкладки и список котировок', [
    ['Открыть новую вкладку графика', 'Ctrl+T', 'new tab'],
    ['Закрыть текущую вкладку', 'Ctrl+W', 'close tab'],
    ['Следующий инструмент списка', '↓ / Пробел', 'watchlist next arrow down space'],
    ['Предыдущий инструмент списка', '↑ / Shift+Пробел', 'watchlist previous arrow up']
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
    dialog.showModal();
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
