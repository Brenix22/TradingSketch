import { openDialog, touchWeb } from './input-focus.mts';
import { localizedMarkup as uiMarkup } from './i18n.ts';
import { actionIcon, type ActionIcon } from './chart-icons.mts';

export type MenuAction = {
  label: string;
  icon?: ActionIcon;
  hint?: string;
  separator?: boolean;
  disabled?: boolean;
  remove?: { label: string; run: () => boolean };
} & ({ run: () => void; children?: never } | { children: readonly MenuAction[] | (() => readonly MenuAction[]); run?: never });
export const isContextKey = (event: KeyboardEvent) => event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');

export function mountContextMenu(id: string, label: string) {
  const menu = document.createElement('div');
  menu.id = id;
  menu.className = 'analogue-context-menu';
  menu.popover = 'auto';
  menu.setAttribute('role','menu');
  menu.setAttribute('aria-label',label);
  document.body.append(menu);
  let trigger: HTMLElement | undefined;
  let position = { x: 0, y: 0 };
  let child: HTMLDivElement | undefined;
  let owner: HTMLButtonElement | undefined;
  let hoverTimer: number | undefined;
  const enabled = (container: HTMLElement) => [...container.querySelectorAll<HTMLButtonElement>(
    ':scope > button:not(:disabled), :scope > .context-menu-row > button:not(:disabled)')];
  const isOpen = () => menu.matches(':popover-open');

  function cancelHover() {
    window.clearTimeout(hoverTimer);
    hoverTimer = undefined;
  }

  function scheduleHover(action: () => void, delay: number) {
    cancelHover();
    hoverTimer = window.setTimeout(() => { if (isOpen()) action(); },delay);
  }

  function closeChild(restoreFocus = false) {
    cancelHover();
    if (child?.matches(':popover-open')) child.hidePopover();
    owner?.setAttribute('aria-expanded','false');
    if (restoreFocus) owner?.focus({preventScroll:true});
    owner = undefined;
  }

  function close(restoreFocus = false) {
    closeChild();
    if (!isOpen()) return;
    menu.hidePopover();
    if (restoreFocus && trigger?.isConnected) trigger.focus({preventScroll:true});
  }

  function place() {
    menu.style.left = Math.max(6, Math.min(position.x, innerWidth-menu.offsetWidth-6)) + 'px';
    menu.style.top = Math.max(6, Math.min(position.y, innerHeight-menu.offsetHeight-6)) + 'px';
    if (owner && child?.matches(':popover-open')) placeChild(child,owner);
  }

  function placeChild(panel: HTMLDivElement, anchor: HTMLButtonElement) {
    const bounds = menu.getBoundingClientRect();
    const right = bounds.right - 2;
    const left = right + panel.offsetWidth + 6 <= innerWidth ? right : bounds.left - panel.offsetWidth + 2;
    panel.style.left = Math.max(6, Math.min(left,innerWidth-panel.offsetWidth-6)) + 'px';
    panel.style.top = Math.max(6, Math.min(anchor.getBoundingClientRect().top - 7, innerHeight-panel.offsetHeight-6)) + 'px';
  }

  function navigate(event: KeyboardEvent, container: HTMLElement) {
    event.stopPropagation();
    if (container === child && (event.key === 'Escape' || event.key === 'ArrowLeft')) {
      event.preventDefault(); closeChild(true); return;
    }
    if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      close(true);
      return;
    }
    if (event.key === 'ArrowRight' && document.activeElement instanceof HTMLButtonElement &&
        document.activeElement.getAttribute('aria-haspopup') === 'menu') {
      event.preventDefault(); document.activeElement.click(); return;
    }
    if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = enabled(container);
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length-1
      : index < 0 ? event.key === 'ArrowUp' ? buttons.length-1 : 0
      : (index+(event.key === 'ArrowUp' ? -1 : 1)+buttons.length)%buttons.length;
    buttons[next].focus({preventScroll:true});
    buttons[next].scrollIntoView({block:'nearest'});
  }
  menu.addEventListener('keydown', event => navigate(event,menu));
  menu.addEventListener('toggle', () => { if (!isOpen()) closeChild(); });
  menu.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') cancelHover(); });
  menu.addEventListener('pointerleave', event => {
    if (event.pointerType === 'mouse') scheduleHover(closeChild,170);
  });
  window.addEventListener('resize',() => { if (isOpen()) place(); });

  function render(container: HTMLElement, items: () => readonly MenuAction[]) {
      container.replaceChildren(...items().flatMap(item => {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('role','menuitem');
        button.disabled = Boolean(item.disabled);
        const icon = document.createElement('span');
        icon.className = 'context-menu-icon';
        if (item.icon) icon.innerHTML = actionIcon(item.icon);
        const text = document.createElement('span');
        text.textContent = item.label;
        button.append(icon,text);
        if (item.hint) {
          const hint = document.createElement('kbd');
          hint.textContent = item.hint.replaceAll('+', ' + ');
          button.append(hint);
        }
        const children = item.children;
        if (children) {
          button.setAttribute('aria-haspopup','menu');
          button.setAttribute('aria-expanded','false');
          const arrow = document.createElement('span');
          arrow.className = 'context-menu-chevron';
          arrow.innerHTML = actionIcon('chevron');
          button.append(arrow);
          const read = typeof children === 'function' ? children : () => children;
          button.onclick = () => openChild(button,item.label,read,true);
          button.onpointerenter = event => {
            if (event.pointerType !== 'mouse') return;
            if (owner === button && child?.matches(':popover-open')) cancelHover();
            else scheduleHover(() => { if (button.matches(':hover')) openChild(button,item.label,read,false); },120);
          };
        } else {
          button.onclick = () => { close(true); item.run?.(); };
          if (container === menu) button.onpointerenter = event => {
            if (event.pointerType === 'mouse') scheduleHover(closeChild,170);
          };
        }
        const row = item.remove ? removableRow(container,items,button,item.remove) : button;
        if (!item.separator) return [row];
        const divider = document.createElement('hr');
        divider.setAttribute('role','separator');
        return [divider,row];
      }));
  }

  function removableRow(container: HTMLElement, items: () => readonly MenuAction[], button: HTMLButtonElement, action: NonNullable<MenuAction['remove']>) {
    const row = document.createElement('div');
    row.className = 'context-menu-row';
    row.setAttribute('role','presentation');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'template-delete';
    remove.setAttribute('role','menuitem');
    remove.setAttribute('aria-label',action.label);
    remove.title = action.label;
    remove.innerHTML = actionIcon('trash');
    const primary = () => enabled(container).filter(item => !item.classList.contains('template-delete'));
    remove.onclick = () => {
      if (!action.run()) return;
      const index = primary().indexOf(button);
      render(container,items);
      if (container === child && owner) placeChild(child,owner);
      const buttons = primary();
      buttons[Math.min(index,buttons.length-1)]?.focus({preventScroll:true});
    };
    row.append(button,remove);
    return row;
  }

  function openChild(anchor: HTMLButtonElement, label: string, items: () => readonly MenuAction[], focus: boolean) {
    cancelHover();
    if (!child) {
      const panel = document.createElement('div');
      panel.id = id + '-submenu'; panel.className = 'analogue-context-menu'; panel.popover = 'auto';
      panel.setAttribute('role','menu');
      panel.addEventListener('keydown', event => navigate(event,panel));
      panel.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') cancelHover(); });
      panel.addEventListener('pointerleave', event => {
        if (event.pointerType === 'mouse' && !(event.relatedTarget instanceof Node && owner?.contains(event.relatedTarget))) {
          scheduleHover(closeChild,170);
        }
      });
      menu.append(panel);
      child = panel;
    }
    if (owner !== anchor || !child.matches(':popover-open')) {
      closeChild();
      owner = anchor;
      child.setAttribute('aria-label',label);
      render(child,items);
      child.showPopover();
      anchor.setAttribute('aria-expanded','true');
      placeChild(child,anchor);
    }
    if (focus) enabled(child)[0]?.focus({preventScroll:true});
  }

  return {
    close, isOpen,
    open(anchor: HTMLElement, x: number, y: number, items: readonly MenuAction[]) {
      trigger = anchor;
      position = {x,y};
      closeChild();
      render(menu,() => items);
      if (child) menu.append(child);
      if (!isOpen()) menu.showPopover();
      place();
      enabled(menu)[0]?.focus({preventScroll:true});
    }
  };
}

export function mountNameDialog(id: string) {
  const dialog = document.createElement('dialog');
  dialog.id = id;
  dialog.className = 'context-name-dialog';
  dialog.setAttribute('aria-labelledby',id+'-title');
  dialog.innerHTML = uiMarkup(`<form><h2 id="${id}-title"></h2><label>Название<input maxlength="80" required autocomplete="off"></label><footer><button type="button">Отмена</button><button class="dialog-save" type="submit">Сохранить</button></footer></form>`);
  document.body.append(dialog);
  const input = dialog.querySelector('input')!;
  dialog.querySelector('button')!.onclick = () => dialog.close();
  input.oninput = () => input.setCustomValidity('');
  return (title: string, value: string, save: (name: string) => void) => {
    dialog.querySelector('h2')!.textContent = title;
    input.value = value;
    input.setCustomValidity('');
    dialog.querySelector('form')!.onsubmit = event => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name) {
        input.setCustomValidity('Введите название.');
        input.reportValidity();
        return;
      }
      dialog.close();
      save(name);
    };
    openDialog(dialog);
    if (!touchWeb()) input.select();
  };
}
