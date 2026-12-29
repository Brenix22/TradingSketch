import { touchWeb } from './input-focus.mts';
import { translate as uiText } from './i18n.ts';
import type { DrawingKind } from './model.ts';
import { compatiblePreset, drawingDefaultTemplate, drawingTemplates, removeDrawingTemplate, saveDefault, saveDrawingTemplate, type Preset } from './template-model.ts';
export * from './template-model.ts';
type Context = { kind: DrawingKind; read: () => Preset; apply: (preset: Preset) => void | Promise<void> };

export function mountTemplates(trigger: HTMLButtonElement, context: () => Context | undefined) {
  const menu = document.createElement('div');
  menu.className = 'drawing-template-menu tool-template-menu';
  menu.popover = 'auto';
  menu.setAttribute('aria-label', uiText('Шаблоны инструментов'));
  trigger.after(menu);
  trigger.popoverTargetElement = menu;
  trigger.setAttribute('aria-expanded', 'false');
  menu.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open'))));

  const button = (label: string, action: () => void) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.addEventListener('click', action);
    return b;
  };
  function position() {
    const rect = trigger.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(rect.left, innerWidth - menu.offsetWidth - 6)) + 'px';
    const down = rect.bottom + menu.offsetHeight + 8 <= innerHeight;
    menu.style.top = (down ? rect.bottom + 5 : Math.max(4, rect.top - menu.offsetHeight - 5)) + 'px';
  }

  trigger.addEventListener('click', event => {
    event.preventDefault();
    if (menu.matches(':popover-open')) { menu.hidePopover(); return; }
    const target = context();
    if (!target) return;
    const message = document.createElement('div');
    message.className = 'template-message';
    message.setAttribute('role', 'status');
    const handle = async (action: () => void | Promise<void>) => {
      try { await action(); menu.hidePopover(); trigger.focus(); }
      catch (error) { message.textContent = error instanceof Error ? error.message : uiText('Не удалось сохранить шаблон.'); }
    };
    const apply = (preset: Preset) => handle(() => target.apply(preset));
    const save = button(uiText('Сохранить шаблон как…'), () => {
      const name = document.createElement('input');
      name.type = 'text'; name.maxLength = 64; name.placeholder = uiText('Название шаблона'); name.setAttribute('aria-label', uiText('Название шаблона'));
      const submit = button(uiText('Сохранить шаблон'), () => {
        const label = name.value.trim();
        if (!label) { if (!touchWeb()) name.focus(); return; }
        void handle(() => {
          if (!saveDrawingTemplate(target.kind,label,target.read())) {
            if (!touchWeb()) name.focus();
            throw new Error(uiText('Шаблон с таким названием уже существует.'));
          }
        });
      });
      name.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); submit.click(); }
      });
      menu.replaceChildren(name, submit, makeDefault, message);
      position();
      if (!touchWeb()) name.focus();
    });
    const useDefault = button(uiText('Применить шаблон по умолчанию'), () => {
      void apply(drawingDefaultTemplate(target.kind));
    });
    const makeDefault = button(uiText('Сохранить как шаблон по умолчанию'), () => void handle(() => saveDefault(target.kind, target.read())));
    let page = 0;
    const render = (direction?: 'previous' | 'next') => {
      const list = drawingTemplates(target.kind);
      const pageSize = Math.max(1, Math.min(10, Math.floor((innerHeight - 180) / 34)));
      const pages = Math.max(1, Math.ceil(list.length / pageSize));
      page = Math.min(page, pages - 1);
      const entries = list.slice(page * pageSize, (page + 1) * pageSize);
      menu.replaceChildren(save, useDefault);
      if (entries.length) menu.append(document.createElement('hr'));
      for (const entry of entries) {
        const row = document.createElement('div');
        row.className = 'template-row';
        const use = button(entry.name, () => void handle(() => target.apply(compatiblePreset(entry.kind, target.kind, entry.values, target.read()))));
        use.title = uiText('Применить шаблон ') + entry.name;
        const remove = button('', () => {
          try {
            removeDrawingTemplate(target.kind,entry.name);
            render(); save.focus();
          } catch { message.textContent = uiText('Не удалось удалить шаблон.'); }
        });
        remove.className = 'template-delete';
        remove.innerHTML = '<svg viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5h11m-8-2h5m-7 2 1 10h7l1-10M7.5 7.5v5m3-5v5"/></svg>';
        remove.setAttribute('aria-label', uiText('Удалить шаблон ') + entry.name);
        remove.title = uiText('Удалить шаблон ') + entry.name;
        row.append(use, remove); menu.append(row);
      }
      if (pages > 1) {
        const controls = document.createElement('div');
        controls.className = 'template-pages';
        const previous = button('‹', () => { page--; render('previous'); });
        previous.setAttribute('aria-label', uiText('Предыдущая страница шаблонов'));
        previous.disabled = !page;
        const next = button('›', () => { page++; render('next'); });
        next.setAttribute('aria-label', uiText('Следующая страница шаблонов'));
        next.disabled = page === pages - 1;
        const count = document.createElement('span');
        count.textContent = `${page + 1} / ${pages}`;
        controls.append(previous, count, next);
        menu.append(controls);
        if (direction) (direction === 'next' && !next.disabled || previous.disabled ? next : previous).focus();
      }
      menu.append(message);
      position();
    };
    menu.showPopover();
    render();
    save.focus();
  });
  return () => { if (menu.matches(':popover-open')) menu.hidePopover(); };
}
