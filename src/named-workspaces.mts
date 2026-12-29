import { openDialog, touchWeb } from './input-focus.mts';
import { phrase as uiPhrase, translate as uiText } from './i18n.ts';
import { preferences } from './preferences.ts';
import { normalizeTabLayout, type mountChartTabs, type TabLayout } from './chart-tabs.mts';

const storageKey = 'named-workspaces-v1';
const nameKey = (name: string) => name.trim().toLocaleLowerCase('ru');

function readWorkspaces(): Map<string, TabLayout> {
  const workspaces = new Map<string, TabLayout>();
  try {
    const raw: unknown = JSON.parse(preferences.getItem(storageKey) ?? '[]');
    if (!Array.isArray(raw)) return workspaces;
    const names = new Set<string>();
    for (const entry of raw) {
      if (typeof entry?.name !== 'string') continue;
      const name = entry.name.trim();
      if (!name || name.length > 80 || names.has(nameKey(name))) continue;
      const layout = normalizeTabLayout(entry.layout, 'candlestick');
      if (!layout) continue;
      names.add(nameKey(name));
      workspaces.set(name, layout);
    }
  } catch { /* Leave the current tabs available if the saved list cannot be read. */ }
  return workspaces;
}

export function mountNamedWorkspaces(tabs: Pick<ReturnType<typeof mountChartTabs>, 'snapshot' | 'restore'>): void {
  const button = document.querySelector<HTMLButtonElement>('#workspaces-button')!;
  const dialog = document.querySelector<HTMLDialogElement>('#workspaces-dialog')!;
  const input = document.querySelector<HTMLInputElement>('#workspace-name')!;
  const form = document.querySelector<HTMLFormElement>('#workspace-save')!;
  const list = document.querySelector<HTMLUListElement>('#workspace-snapshots')!;
  const empty = document.querySelector<HTMLElement>('#workspace-empty')!;
  const feedback = document.querySelector<HTMLElement>('#workspace-feedback')!;

  function report(message = ''): void {
    feedback.hidden = !message;
    feedback.textContent = message;
  }

  function render(): void {
    const workspaces = readWorkspaces();
    empty.hidden = workspaces.size > 0;
    list.hidden = workspaces.size === 0;
    list.replaceChildren(...Array.from(workspaces, ([name, layout]) => {
      const row = document.createElement('li');
      const open = document.createElement('button');
      open.type = 'button';
      open.setAttribute('aria-label', uiPhrase`Открыть пространство «${name}»`);
      const title = document.createElement('strong');
      title.textContent = name;
      const symbols = document.createElement('span');
      symbols.textContent = layout.tabs.map(tab => tab.view.symbol).join(' · ');
      symbols.title = symbols.textContent;
      open.append(title, symbols);
      open.addEventListener('click', () => {
        dialog.close();
        tabs.restore(layout);
        button.dispatchEvent(new CustomEvent('workspace-selected',{detail:name}));
      });
      row.append(open);
      return row;
    }));
  }

  button.addEventListener('click', () => {
    render();
    input.value = '';
    report();
    openDialog(dialog);
  });

  input.addEventListener('input', () => report());
  form.addEventListener('submit', event => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) {
      report(uiText('Введите название пространства.'));
      if (!touchWeb()) input.focus();
      return;
    }
    const workspaces = readWorkspaces();
    if ([...workspaces.keys()].some(current => nameKey(current) === nameKey(name))) {
      report(uiText('Это название уже занято. Введите другое.'));
      if (!touchWeb()) input.select();
      return;
    }
    try {
      workspaces.set(name, tabs.snapshot());
      preferences.setItem(storageKey, JSON.stringify(Array.from(workspaces, ([name, layout]) => ({ name, layout }))));
      button.dispatchEvent(new CustomEvent('workspace-selected',{detail:name}));
      render();
      input.value = '';
      report(uiPhrase`Пространство «${name}» сохранено.`);
      if (!touchWeb()) input.focus();
    } catch {
      report(uiText('Не удалось сохранить пространство. Текущие вкладки открыты.'));
    }
  });
}
