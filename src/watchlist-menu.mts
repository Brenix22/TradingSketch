import { openDialog, touchWeb } from './input-focus.mts';
import { SOURCE_LABELS } from './localized-market.mts';
import { translate as uiText, localizedMarkup as uiMarkup, phrase as uiPhrase } from './i18n.ts';
import { mountContextMenu, isContextKey, type MenuAction } from './context-menu.mts';
import { instrumentLabel } from './chart-controls.mts';
import { PRIMARY_SPOT_SYMBOLS, SPOT_SOURCES, instrumentParts, type Instrument } from './model.ts';
import type { ListState, WatchCatalog } from './watchlists.mts';

export function mountWatchlistMenu(read: () => ListState, save: (state: ListState) => void, catalog: WatchCatalog, defaults: Instrument[]) {
  const panel = document.getElementById('watchlist-panel')!;
  const trigger = document.getElementById('watchlist-more')!;
  const menu = mountContextMenu('watchlist-menu',uiText('Действия со списком котировок'));
  const dialog = document.createElement('dialog');
  dialog.id = 'watchlist-action';
  dialog.setAttribute('aria-labelledby', 'watchlist-action-title');
  dialog.innerHTML = uiMarkup('<form><h2 id="watchlist-action-title"></h2><div class="watch-fields"></div><div class="dialog-actions"><button type="button">Отмена</button><button class="dialog-save" type="submit">Сохранить</button></div></form>');
  document.body.append(dialog);
  const fields = dialog.querySelector<HTMLElement>('.watch-fields')!;
  const form = dialog.querySelector('form')!;
  const submit = dialog.querySelector<HTMLButtonElement>('[type=submit]')!;
  dialog.querySelector('button')!.onclick = () => dialog.close();
  let source: HTMLElement = trigger;
  let pickerGeneration = 0;
  dialog.addEventListener('close', () => { pickerGeneration++; (source.isConnected ? source : trigger).focus(); });

  function edit(title: string, confirm: string, apply?: () => void) {
    dialog.querySelector('h2')!.textContent = title;
    fields.replaceChildren();
    submit.textContent = confirm;
    submit.hidden = !apply;
    form.onsubmit = event => {
      event.preventDefault();
      if (!apply) return;
      apply();
      dialog.close();
    };
    openDialog(dialog);
  }

  function sectionName(id?: string) {
    const state = structuredClone(read());
    const target = state.sections.find(group => group.id === id);
    const input = document.createElement('input');
    input.value = target?.name ?? '';
    input.required = true;
    input.maxLength = 80;
    input.pattern = '.*\\S.*';
    input.setAttribute('aria-label', uiText('Название раздела'));
    input.placeholder = uiText('Название раздела');
    edit(target ? uiText('Переименовать раздел') : uiText('Новый раздел'), target ? uiText('Сохранить') : uiText('Создать'), () => {
      if (target) target.name = input.value.trim();
      else state.sections.push({ id: crypto.randomUUID(), name: input.value.trim(), symbols: [] });
      save(state);
    });
    fields.append(input); if (!touchWeb()) input.focus(); if (!touchWeb()) input.select();
  }

  function pick(id?: string) {
    const state = structuredClone(read());
    let target = state.sections.find(group => group.id === id) ?? state.sections[0];
    if (!target) {
      target = { id: crypto.randomUUID(), name: uiText('Мой список'), symbols: [] };
      state.sections.push(target);
    }
    edit(uiText('Добавить инструмент'), '');
    const generation = ++pickerGeneration;
    const input = document.createElement('input');
    input.type = 'search'; input.placeholder = uiText('Тикер или название'); input.setAttribute('aria-label', input.placeholder);
    const status = document.createElement('p');
    status.setAttribute('role', 'status'); status.textContent = uiText('Загрузка каталогов бирж…');
    const list = document.createElement('div'); list.className = 'watch-candidates';
    fields.append(input, status, list); if (!touchWeb()) input.focus();
    const primarySpot = SPOT_SOURCES.flatMap(feed => PRIMARY_SPOT_SYMBOLS.map((symbol): Instrument => `${feed}:${symbol}`));
    const local = [...new Set([...defaults, ...primarySpot, ...state.sections.flatMap(group => group.symbols)])];
    let candidates = local;
    function filter() {
      const query = input.value.trim().toUpperCase();
      const matches = candidates.filter(instrument => {
        const [feed, symbol] = instrumentParts(instrument);
        return `${symbol} ${instrumentLabel(symbol)} ${SOURCE_LABELS[feed]}`.toUpperCase().includes(query);
      });
      const active = document.activeElement;
      const focusedInstrument = active instanceof HTMLButtonElement && list.contains(active) ? active.dataset.instrument : undefined;
      list.replaceChildren();
      for (const instrument of matches.slice(0, 60)) {
        const [feed, symbol] = instrumentParts(instrument);
        const previous = state.sections.find(group => group.symbols.includes(instrument));
        const present = state.visible.includes(instrument);
        const button = document.createElement('button');
        button.type = 'button'; button.dataset.symbol = symbol;
        button.dataset.instrument = instrument;
        button.disabled = previous === target && present;
        const label = document.createElement('strong'); label.textContent = symbol;
        const detail = document.createElement('small');
        const action = button.disabled ? uiText('Уже в разделе') : present && previous ? uiText('Перенести из «') + previous.name + '»' : instrumentLabel(symbol);
        detail.textContent = `${SOURCE_LABELS[feed]} · ${action}`;
        button.append(label, detail);
        button.onclick = () => {
          catalog.rowFor(instrument);
          if (previous !== target) {
            if (previous) previous.symbols = previous.symbols.filter(value => value !== instrument);
            target.symbols.push(instrument);
          }
          if (!present) state.visible.push(instrument);
          save(state); dialog.close();
        };
        list.append(button);
      }
      if (!matches.length) list.textContent = uiText('Инструменты не найдены');
      if (focusedInstrument) {
        const replacement = [...list.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
          .find(button => button.dataset.instrument === focusedInstrument);
        (replacement ?? input).focus({preventScroll:true});
      }
    }
    input.oninput = filter;
    input.onkeydown = event => {
      if (event.key === 'Enter') { event.preventDefault(); list.querySelector<HTMLButtonElement>('button:not(:disabled)')?.click(); }
      if (event.key === 'ArrowDown') { event.preventDefault(); list.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus(); }
    };
    filter();
    void catalog.searchCatalog().then(values => {
      if (!dialog.open || generation !== pickerGeneration) return;
      candidates = [...new Set([...local, ...values])];
      status.textContent = uiText('Раздел: ') + target.name;
      filter();
    }).catch(() => {
      if (dialog.open && generation === pickerGeneration) status.textContent = uiText('Каталоги бирж недоступны. Можно выбрать известный инструмент.');
    });
  }

  function open(anchor: HTMLElement, x: number, y: number) {
    source = anchor;
    const state = structuredClone(read());
    const group = state.sections.find(item => item.id === anchor.closest('details')?.dataset.section);
    const row = anchor.closest<HTMLButtonElement>('.asset');
    const instrument = row?.dataset.instrument as Instrument | undefined;
    const items: MenuAction[] = [];
    function item(label: string, icon: MenuAction['icon'], run: () => void, separator = false) {
      items.push({label,icon,run,separator});
    }
    if (group) {
      item(uiText('Переименовать'), 'edit', () => sectionName(group.id));
      item(uiText('Удалить раздел'), 'trash', () => {
        edit(uiText('Удалить раздел «') + group.name + '»?', uiText('Удалить'), () => {
          state.sections = state.sections.filter(section => section !== group);
          state.visible = state.visible.filter(value => !group.symbols.includes(value));
          save(state);
        });
        fields.textContent = uiText('Инструменты раздела будут убраны из списка. Графики и рисунки сохранятся.');
      });
    }
    item(uiText('Добавить инструмент'), 'plus', () => pick(group?.id), Boolean(group));
    item(uiText('Новый раздел'), 'folderAdd', () => sectionName());
    if (row && group && instrument) {
      item(uiText('Убрать из списка'), 'minus', () => { state.visible = state.visible.filter(value => value !== instrument); save(state); trigger.focus(); }, true);
      if (state.sections.length > 1) item(uiText('Переместить в раздел…'), 'moveRight', () => {
        const select = document.createElement('select'); select.setAttribute('aria-label', uiText('Раздел назначения'));
        for (const section of state.sections.filter(section => section !== group)) select.add(new Option(section.name, section.id));
        const [feed, symbol] = instrumentParts(instrument);
        edit(uiPhrase`Переместить ${symbol} · ${SOURCE_LABELS[feed]}`, uiText('Переместить'), () => {
          group.symbols = group.symbols.filter(value => value !== instrument);
          state.sections.find(section => section.id === select.value)!.symbols.push(instrument); save(state);
        });
        fields.append(select); if (!touchWeb()) select.focus();
      });
      item(row.dataset.flagged === 'true' ? uiText('Снять метку') : uiText('Поставить метку'), 'flag', () => { row.dispatchEvent(new Event('watchlist:flag')); row.focus(); });
    }
    menu.open(anchor,x,y,items);
  }
  panel.addEventListener('contextmenu', event => {
    event.preventDefault();
    const target = event.target as HTMLElement;
    const anchor = target.closest<HTMLElement>('.asset,summary') ?? target;
    open(anchor,event.clientX,event.clientY);
  });
  function openAt(anchor: HTMLElement) { const r = anchor.getBoundingClientRect(); open(anchor,r.left,r.bottom); }
  trigger.onclick = () => openAt(trigger);
  panel.addEventListener('keydown', event => {
    if (isContextKey(event)) {
      event.preventDefault(); openAt(event.target as HTMLElement);
    }
  });
}
