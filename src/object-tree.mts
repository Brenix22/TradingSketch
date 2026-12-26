import { translate as uiText, localizedMarkup as uiMarkup, phrase as uiPhrase } from './i18n.ts';
import { preferences } from './preferences.ts';
import type { Drawing, Instrument } from './model.ts';
import { actionIcon, type ActionIcon } from './chart-icons.mts';
import { isContextKey, mountContextMenu, mountNameDialog, type MenuAction } from './context-menu.mts';
import { treeDragMotion } from './tree-drag.mts';
import { displayRootOrder, folderNameLimit, insertRootRows, isTreeRoot, normalizeFolderName,
  type TreePlacement, type TreeRoot } from './object-tree-order.mts';

type Folder = { id: string; name: string; collapsed: boolean; hidden: boolean; locked: boolean };
type Layout = { folders: Folder[]; order: string[]; parent: Record<string, string>; rootOrder: TreeRoot[] };
type TreeIndicator = { id: string; label: string; hidden?: boolean };
type Drag = { kind: 'folder' | 'indicator'; id: string } | { kind: 'drawing'; ids: string[] };
type Drop = { row: HTMLElement; parent: string; placement?: TreePlacement };
type TreeViewport = { scrollTop: number; offset: number; rows: TreeRoot[]; index: number; folder?: string };
const fresh = (): Layout => ({ folders: [], order: [], parent: {}, rootOrder: [] });
const layoutKey = (instrument: string) => 'object-tree:' + instrument;
const rowSelector = '.tree-folder-header, .object-row, .tree-indicator';

function treeRowKey(row: HTMLElement): TreeRoot {
  if (row.dataset.objectId) return `drawing:${row.dataset.objectId}`;
  if (row.dataset.indicatorId) return `indicator:${row.dataset.indicatorId}`;
  return `folder:${row.parentElement!.dataset.folder}`;
}

export function readLayout(instrument: string): Layout {
  try {
    const raw = JSON.parse(preferences.getItem(layoutKey(instrument)) ?? 'null');
    if (raw && Array.isArray(raw.folders) && Array.isArray(raw.order) && raw.parent && typeof raw.parent === 'object') {
      const folders = raw.folders.filter((folder: Folder) => folder && typeof folder.id === 'string' && /^[\w-]+$/.test(folder.id) &&
        typeof folder.name === 'string').map(({ id, name, collapsed, hidden, locked }: Folder) => ({
        id, name, collapsed: collapsed === true, hidden: hidden === true, locked: locked === true
      }));
      const parent = Object.fromEntries(Object.entries(raw.parent).filter(([, id]) => typeof id === 'string')) as Layout['parent'];
      return { folders, order: raw.order.filter((id: unknown) => typeof id === 'string'), parent,
        rootOrder: Array.isArray(raw.rootOrder) ? raw.rootOrder.filter(isTreeRoot) : [] };
    }
  } catch { /* Recover the flat list when the saved layout cannot be read. */ }
  return fresh();
}

type TreeActions = {
  select: (ids: string[]) => void;
  toggle: (ids: string[], property: 'hidden' | 'locked') => void;
  remove: (ids: string[], replayGroup?: (direction: 'undo' | 'redo') => void) => void;
  refresh: (ids: string[]) => void;
  recordMove: (replay: (direction: 'undo' | 'redo') => void) => void;
  rename: (id: string, name: string) => void;
  copy: (ids: string[]) => void;
  edit: (item: Drawing) => void;
};

export function mountObjectTree(list: HTMLElement, instrument: () => Instrument, selection: () => Set<string>,
  actions: TreeActions) {
  const menu = mountContextMenu('object-context-menu',uiText('Действия с объектами'));
  const nameDialog = mountNameDialog('object-name-dialog');
  const deleteDialog = document.createElement('dialog');
  deleteDialog.id = 'delete-drawing-group';
  deleteDialog.className = 'context-name-dialog';
  deleteDialog.setAttribute('aria-labelledby', 'delete-drawing-group-title');
  deleteDialog.innerHTML = uiMarkup('<form method="dialog"><h2 id="delete-drawing-group-title"></h2><p></p><footer><button value="cancel" autofocus>Отмена</button><button class="dialog-save" value="delete">Удалить</button></footer></form>');
  document.body.append(deleteDialog);
  const commands = document.createElement('div');
  commands.className = 'tree-commands';
  list.before(commands);
  const panel = list.parentElement!;
  const motion = treeDragMotion(panel, commands, (element, y) => showDrop(dropAt(element, y)));
  function command(title: string, icon: ActionIcon, click: () => void) {
    const button = document.createElement('button');
    button.type = 'button'; button.title = title; button.setAttribute('aria-label', title);
    button.innerHTML = actionIcon(icon); button.onclick = click; commands.append(button);
    return button;
  }
  let current = '';
  let arrangedInstrument = '';
  let layout = fresh();
  let nodes = new Map<string, HTMLElement>();
  let drawings: readonly Drawing[] = [];
  let indicators: readonly TreeIndicator[] = [];
  let dragging: Drag | undefined;
  let dragSource: HTMLElement | undefined;
  let dropRow: HTMLElement | undefined;
  let renaming: { id: string; input: HTMLInputElement } | undefined;
  let deletion: { instrument: string; folder: string } | undefined;
  const save = () => preferences.setItem(layoutKey(current), JSON.stringify(layout));
  function syncLayout() {
    const active = instrument();
    if (current === active) return;
    current = active;
    endDrag();
    menu.close();
    renaming = undefined;
    layout = readLayout(current);
    nodes.clear();
    drawings = [];
  }
  const memberIds = (folder: Folder) => drawings.filter(item => layout.parent[item.id] === folder.id).map(item => item.id);
  const isGroupHidden = (folder: Folder) => {
    const members = drawings.filter(item => layout.parent[item.id] === folder.id);
    return members.length > 0 && (folder.hidden || members.every(item => item.hidden));
  };
  function toggleFolder(folder: Folder, property: 'hidden' | 'locked') {
    const ids = memberIds(folder);
    if (property === 'hidden') {
      actions.toggle(ids, 'hidden');
      return;
    }
    folder.locked = !folder.locked;
    save();
    actions.refresh(ids);
  }
  function askDelete(folder: Folder) {
    deletion = { instrument: current, folder: folder.id };
    deleteDialog.querySelector('h2')!.textContent = uiPhrase`Удалить группу «${folder.name}»?`;
    const count = memberIds(folder).length;
    deleteDialog.querySelector('p')!.textContent = count ? uiPhrase`Рисунков в группе: ${count}. Группу и рисунки можно восстановить одним действием «Отменить».`
      : uiText('Группу можно восстановить действием «Отменить».');
    deleteDialog.returnValue = 'cancel';
    deleteDialog.showModal();
  }
  deleteDialog.addEventListener('close', () => {
    const request = deletion;
    deletion = undefined;
    if (!request || deleteDialog.returnValue !== 'delete' || request.instrument !== current || request.instrument !== instrument()) return;
    const index = layout.folders.findIndex(folder => folder.id === request.folder);
    if (index < 0) return;
    const folder = { ...layout.folders[index] };
    const members = memberIds(folder);
    const assignments = Object.keys(layout.parent).filter(id => layout.parent[id] === folder.id);
    // Use the instrument that owned the group even if a queued write completes after a tab switch.
    actions.remove(members, direction => {
      const target = current === request.instrument ? layout : readLayout(request.instrument);
      if (direction === 'undo') {
        if (!target.folders.some(entry => entry.id === folder.id)) target.folders.splice(index, 0, { ...folder });
        for (const id of assignments) target.parent[id] = folder.id;
      } else {
        target.folders = target.folders.filter(entry => entry.id !== folder.id);
        for (const id of assignments) if (target.parent[id] === folder.id) delete target.parent[id];
      }
      preferences.setItem(layoutKey(request.instrument), JSON.stringify(target));
    });
  });
  const drawingOrder = () => [...new Set([...layout.order, ...nodes.keys()])].filter(id => nodes.has(id));
  // Rows without a manual order follow insertion order. Undo recreates deleted
  // rows at the end of the map, so keep their original slots across a restart.
  function rememberRemovalOrder() {
    const owner = current;
    const order = [...new Set([...layout.order, ...nodes.keys()])];
    if (order.length === layout.order.length) return;
    return (direction: 'undo' | 'redo') => {
      if (direction !== 'undo') return;
      const target = owner === current ? layout : readLayout(owner);
      target.order = [...new Set([...target.order, ...order])];
      preferences.setItem(layoutKey(owner), JSON.stringify(target));
    };
  }
  const defaultRoots = (): TreeRoot[] => [
    ...indicators.map(({ id }): TreeRoot => `indicator:${id}`),
    ...layout.folders.map(({ id }): TreeRoot => `folder:${id}`),
    ...drawingOrder().filter(id => !layout.folders.some(folder => folder.id === layout.parent[id]))
      .map((id): TreeRoot => `drawing:${id}`)
  ];
  // Replay only ordering and moved memberships. Later renames, locks and collapse
  // changes belong to the folder and must survive an undo.
  function rememberMove(ids: string[]) {
    const owner = current;
    const snapshot = () => ({
      order: layout.order, roots: layout.rootOrder, parents: ids.map(id => layout.parent[id])
    });
    const before = snapshot();
    return () => {
      const after = snapshot();
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      actions.recordMove(direction => {
        const state = direction === 'undo' ? before : after;
        const target = owner === current ? layout : readLayout(owner);
        target.order = state.order;
        target.rootOrder = state.roots;
        ids.forEach((id, i) => {
          const parent = state.parents[i];
          if (parent && target.folders.some(folder => folder.id === parent)) target.parent[id] = parent;
          else delete target.parent[id];
        });
        preferences.setItem(layoutKey(owner), JSON.stringify(target));
        if (owner === current && owner === instrument() && ids.length) actions.refresh(ids);
      });
    };
  }
  function move(ids: string[], parent: string, target?: TreePlacement) {
    const anchor = target?.key.startsWith('drawing:') ? target.key.slice('drawing:'.length) : undefined;
    if (anchor && ids.includes(anchor)) return;
    const roots = defaultRoots();
    const order = drawingOrder().filter(id => !ids.includes(id));
    const index = anchor === undefined ? -1 : order.indexOf(anchor);
    order.splice(index < 0 ? order.length : index + (target?.edge === 'after' ? 1 : 0), 0, ...ids);
    layout.order = order;
    for (const id of ids) {
      if (parent) layout.parent[id] = parent;
      else delete layout.parent[id];
    }
    if (!parent) layout.rootOrder = insertRootRows(layout.rootOrder, roots, ids.map((id): TreeRoot => `drawing:${id}`), target);
    save(); actions.refresh(ids);
  }
  function createFolder(ids: string[], name = nextFolderName()) {
    const folder = { id: crypto.randomUUID(), name, collapsed: false, hidden: false, locked: false };
    layout.folders.push(folder);
    move(ids, folder.id);
  }
  function nextFolderName() {
    let suffix = layout.folders.length+1;
    while (layout.folders.some(folder => folder.name === `Группа ${suffix}`)) suffix++;
    return uiPhrase`Группа ${suffix}`;
  }
  const groupButton = command(uiText('Создать группу из выбранных объектов'),'folderAdd',() => createFolder([...selection()]));
  const hideButton = command(uiText('Скрыть или показать выбранные объекты'),'eye',() => actions.toggle([...selection()],'hidden'));
  const removeButton = command(uiText('Удалить выбранные объекты'),'trash',() => actions.remove([...selection()]));
  const folderTitle = (id: string) => list.querySelector<HTMLButtonElement>(`[data-folder="${id}"] .tree-folder-title`);
  function beginRename(folder: Folder) {
    if (current !== instrument() || !layout.folders.includes(folder)) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'tree-folder-rename';
    input.maxLength = folderNameLimit;
    input.value = folder.name;
    input.setAttribute('aria-label', uiText('Название группы'));
    renaming = { id: folder.id, input };
    function finish(commit: boolean, focus: boolean) {
      if (renaming?.input !== input) return;
      renaming = undefined;
      if (commit && current === instrument() && layout.folders.includes(folder)) {
        const name = normalizeFolderName(input.value, folder.name);
        if (name !== folder.name) { folder.name = name; save(); }
      }
      arrange();
      if (focus) folderTitle(folder.id)?.focus({ preventScroll: true });
    }
    input.addEventListener('keydown', event => {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === 'Enter', true);
    });
    input.addEventListener('blur', () => queueMicrotask(() => {
      if (document.activeElement !== input) finish(false, false);
    }));
    arrange();
    input.focus({ preventScroll: true });
    input.select();
  }

  const expandedRows = () => [...list.querySelectorAll<HTMLElement>(rowSelector)]
    .filter(row => !row.closest('.tree-folder-children[hidden]'));

  function rememberPosition(): TreeViewport | undefined {
    if (arrangedInstrument !== current || !panel.clientHeight || panel.scrollTop === 0) return;
    const scrollTop = panel.scrollTop;
    const toolbarBottom = commands.getBoundingClientRect().bottom;
    const panelBounds = panel.getBoundingClientRect();
    const rows = expandedRows();
    const index = rows.findIndex(row => {
      const bounds = row.getBoundingClientRect();
      return bounds.bottom > toolbarBottom && bounds.top < panelBounds.bottom;
    });
    const row = rows[index];
    return { scrollTop, rows: rows.map(treeRowKey), index,
      offset: row ? row.getBoundingClientRect().top - panelBounds.top : 0,
      folder: row?.closest<HTMLElement>('.tree-folder-children')?.parentElement?.dataset.folder };
  }

  function restorePosition(view: TreeViewport): HTMLElement | undefined {
    const visible = new Map(expandedRows().map(row => [treeRowKey(row), row]));
    let row = visible.get(view.rows[view.index]);
    let offset = view.offset;
    if (!row && view.folder && layout.folders.some(folder => folder.id === view.folder && folder.collapsed)) {
      row = visible.get(`folder:${view.folder}`);
      offset = Math.max(commands.getBoundingClientRect().height, offset);
    }
    if (!row && view.index >= 0) {
      const nearby = view.rows.slice(view.index + 1).concat(view.rows.slice(0, view.index).reverse());
      const next = nearby.find(key => visible.has(key));
      if (next) row = visible.get(next);
    }
    panel.scrollTop = row ? panel.scrollTop + row.getBoundingClientRect().top - panel.getBoundingClientRect().top - offset
      : view.scrollTop;
    return row;
  }

  function arrange() {
    const viewport = rememberPosition();
    arrangedInstrument = current;
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusedRow = focused?.closest<HTMLElement>(rowSelector);
    const focusedFolder = focused?.closest<HTMLElement>('.tree-folder-header')?.closest<HTMLElement>('[data-folder]')?.dataset.folder;
    const focusedAction = focused?.dataset.groupAction;
    const focusedToggle = focused?.classList.contains('tree-folder-toggle');
    const selectedFolders = new Set([...selection()].map(id => layout.parent[id]));
    const children = new Map<string, HTMLElement>();
    const roots = new Map<TreeRoot, HTMLElement>();
    const fragment = document.createDocumentFragment();
    for (const folder of layout.folders) {
      const hidden = isGroupHidden(folder);
      const members = memberIds(folder);
      const group = document.createElement('section'); group.className = 'tree-folder'; group.dataset.folder = folder.id;
      group.dataset.selected = String(selectedFolders.has(folder.id));
      group.dataset.hidden = String(hidden);
      group.dataset.locked = String(folder.locked);
      const header = document.createElement('div'); header.className = 'tree-folder-header';
      const body = document.createElement('div'); body.hidden = folder.collapsed;
      body.id = `tree-folder-children-${folder.id}`;
      body.className = 'tree-folder-children';
      const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'tree-folder-toggle';
      const toggleLabel = uiPhrase`${folder.collapsed ? uiText('Развернуть') : uiText('Свернуть')} группу «${folder.name}»`;
      toggle.title = toggleLabel;
      toggle.setAttribute('aria-label', toggleLabel);
      toggle.setAttribute('aria-expanded', String(!folder.collapsed));
      toggle.setAttribute('aria-controls', body.id);
      toggle.innerHTML = actionIcon('chevron');
      toggle.onclick = () => { folder.collapsed = !folder.collapsed; save(); arrange(); };
      const title = document.createElement('button'); title.type = 'button'; title.className = 'tree-folder-title';
      title.draggable = true;
      title.innerHTML = actionIcon('folder');
      const label = document.createElement('span');
      label.className = 'tree-folder-label'; label.textContent = folder.name; title.append(label);
      title.title = folder.name;
      title.setAttribute('aria-haspopup','menu');
      title.setAttribute('aria-keyshortcuts', 'F2');
      title.onclick = event => {
        actions.select(event.ctrlKey || event.metaKey ? [...new Set([...selection(), ...members])] : members);
      };
      header.append(toggle, renaming?.id === folder.id ? renaming.input : title);
      for (const [action, icon, text, pressed] of [
        ['locked', folder.locked ? 'lock' : 'unlock', folder.locked ? uiText('Разблокировать группу') : uiText('Заблокировать группу'), folder.locked],
        ['hidden', hidden ? 'eyeOff' : 'eye', hidden ? uiText('Показать группу') : uiText('Скрыть группу'), hidden],
        ['delete', 'trash', uiText('Удалить группу'), undefined]
      ] as const) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'tree-folder-action'; button.dataset.groupAction = action;
        button.disabled = action === 'hidden' && !members.length;
        button.title = text; button.setAttribute('aria-label', text);
        if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed));
        button.innerHTML = actionIcon(icon);
        button.onclick = () => action === 'delete' ? askDelete(folder) : toggleFolder(folder, action);
        header.append(button);
      }
      children.set(folder.id, body); group.append(header, body); roots.set(`folder:${folder.id}`, group);
    }
    for (const indicator of indicators) {
      const row = document.createElement('div');
      row.className = 'tree-indicator';
      row.draggable = true;
      row.tabIndex = 0;
      row.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
      row.dataset.indicatorId = indicator.id;
      row.dataset.hidden = String(Boolean(indicator.hidden));
      const icon = document.createElement('span');
      icon.className = 'object-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = actionIcon('indicator');
      const label = document.createElement('span');
      label.className = 'tree-indicator-label';
      label.textContent = indicator.label;
      row.title = indicator.label + (indicator.hidden ? uiText(' · скрыт') : '') + uiText(' · Перетащите или нажмите Alt+↑/↓');
      row.append(icon, label);
      if (indicator.hidden) {
        const hidden = document.createElement('span');
        hidden.className = 'object-icon';
        hidden.setAttribute('aria-label', uiText('Индикатор скрыт'));
        hidden.innerHTML = actionIcon('eyeOff');
        row.append(hidden);
      }
      roots.set(`indicator:${indicator.id}`, row);
    }
    for (const id of drawingOrder()) {
      const node = nodes.get(id)!;
      node.draggable = true;
      const body = children.get(layout.parent[id]);
      if (body) body.append(node);
      else roots.set(`drawing:${id}`, node);
    }
    fragment.append(...displayRootOrder(layout.rootOrder, defaultRoots()).map(key => roots.get(key)!));
    list.replaceChildren(fragment);
    if (focused && list.contains(focused)) focused.focus({ preventScroll: true });
    else if (focusedFolder) {
      const control = focusedAction ? `[data-group-action="${focusedAction}"]` : focusedToggle ? '.tree-folder-toggle' : '.tree-folder-title';
      (list.querySelector<HTMLElement>(`[data-folder="${focusedFolder}"] ${control}`) ?? list).focus({preventScroll:true});
    }
    const visibleAnchor = viewport && restorePosition(viewport);
    if (focusedRow && (!list.contains(focusedRow) || focusedRow.closest('.tree-folder-children[hidden]')) &&
        (document.activeElement === document.body || document.activeElement === list)) {
      (visibleAnchor?.querySelector<HTMLElement>('button:not(:disabled)') ?? list).focus({ preventScroll: true });
    }
  }
  function openContext(target: Element, x: number, y: number) {
    const row = target.closest<HTMLElement>('[data-object-id]');
    const heading = target.closest<HTMLElement>('.tree-folder-header');
    const folder = layout.folders.find(item => item.id === heading?.closest<HTMLElement>('[data-folder]')?.dataset.folder);
    const record = drawings.find(item => item.id === row?.dataset.objectId);
    const members = folder ? drawings.filter(item => layout.parent[item.id] === folder.id)
      : record && selection().has(record.id) ? drawings.filter(item => selection().has(item.id))
      : record ? [record] : [];
    const ids = members.map(item => item.id);
    if (record && !selection().has(record.id)) actions.select(ids);
    const items: MenuAction[] = [];
    const anchor = row?.querySelector<HTMLElement>('.object-select') ?? (folder
      ? list.querySelector<HTMLElement>(`[data-folder="${folder.id}"] .tree-folder-title`) : groupButton);
    if (record || !folder) items.push({label:uiText('Создать группу объектов'),icon:'folderAdd',run:() => (ids.length
      ? createFolder(ids) : nameDialog(uiText('Новая группа'),nextFolderName(),name => createFolder([],name)))});
    if (folder || record && ids.length === 1) items.push({label:uiText('Переименовать'),icon:'edit',run:() => {
      if (folder) beginRename(folder);
      else if (record) nameDialog(uiText('Переименовать объект'),record.name || anchor?.textContent?.trim() || '',name => actions.rename(record.id,name));
    }});
    if (folder) {
      const hidden = isGroupHidden(folder);
      if (ids.length) items.push({label:uiText('Копировать'),icon:'copy',separator:true,run:() => actions.copy(ids)});
      items.push(
        {label:folder.locked ? uiText('Разблокировать группу') : uiText('Заблокировать группу'),icon:folder.locked ? 'unlock' : 'lock',run:() => toggleFolder(folder,'locked')},
        {label:hidden ? uiText('Показать группу') : uiText('Скрыть группу'),icon:hidden ? 'eye' : 'eyeOff',disabled:!ids.length,run:() => toggleFolder(folder,'hidden')},
        {label:uiText('Удалить группу'),icon:'trash',run:() => askDelete(folder)});
    } else if (ids.length) {
      const editableLock = members.filter(item => !flags(item.id)?.locked);
      const allLocked = editableLock.every(item => item.locked);
      const allHidden = members.every(item => item.hidden || flags(item.id)?.hidden);
      items.push({label:uiText('Копировать'),icon:'copy',separator:true,run:() => actions.copy(ids)},
        {label:allLocked ? uiText('Разблокировать') : uiText('Заблокировать'),icon:allLocked ? 'unlock' : 'lock',disabled:!editableLock.length,run:() => actions.toggle(ids,'locked')},
        {label:allHidden ? uiText('Показать') : uiText('Скрыть'),icon:allHidden ? 'eye' : 'eyeOff',run:() => actions.toggle(ids,'hidden')},
        {label:uiText('Удалить'),icon:'trash',hint:'Del',run:() => actions.remove(ids)});
    }
    if (folder) items.push({label:uiText('Разгруппировать'),icon:'folder',separator:true,run:() => {
      layout.folders = layout.folders.filter(item => item !== folder);
      for (const [id,parent] of Object.entries(layout.parent)) if (parent === folder.id) delete layout.parent[id];
      save(); actions.refresh(ids);
      if (anchor === document.activeElement || document.activeElement === document.body) list.focus({preventScroll:true});
    }});
    if (record && ids.length === 1) items.push({label:uiText('Настройки…'),icon:'settings',separator:true,run:() => actions.edit(record)});
    menu.open(anchor ?? list,x,y,items);
  }
  list.tabIndex = -1;
  function reorder(key: TreeRoot, target?: TreePlacement, focus = false) {
    const roots = defaultRoots();
    if (!roots.includes(key) || (target && !roots.includes(target.key))) return;
    const next = insertRootRows(layout.rootOrder, roots, [key], target);
    if (JSON.stringify(displayRootOrder(next, roots)) === JSON.stringify(displayRootOrder(layout.rootOrder, roots))) return;
    const record = rememberMove([]);
    layout.rootOrder = next;
    save();
    record();
    arrange();
    if (focus) {
      const row = Array.from(list.querySelectorAll<HTMLElement>('.tree-indicator')).find(el => treeRowKey(el) === key);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({block:'nearest'});
    }
  }
  list.addEventListener('contextmenu',event => {
    if (!(event.target instanceof Element)) return;
    event.preventDefault();
    openContext(event.target,event.clientX,event.clientY);
  });
  list.addEventListener('keydown',event => {
    if (!(event.target instanceof HTMLElement)) return;
    if (event.target.matches('.tree-indicator') && event.altKey && !event.ctrlKey && !event.shiftKey &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      event.stopPropagation();
      const roots = displayRootOrder(layout.rootOrder, defaultRoots());
      const key = treeRowKey(event.target);
      const up = event.key === 'ArrowUp';
      const neighbor = roots[roots.indexOf(key) + (up ? -1 : 1)];
      if (neighbor) reorder(key, {key:neighbor, edge:up ? 'before' : 'after'}, true);
      return;
    }
    if (event.key === 'F2' && !event.target.matches('input')) {
      const id = event.target.closest<HTMLElement>('.tree-folder-header')?.parentElement?.dataset.folder;
      const folder = layout.folders.find(item => item.id === id);
      if (folder) { event.preventDefault(); beginRename(folder); }
      return;
    }
    if (!isContextKey(event)) return;
    event.preventDefault();
    const bounds = event.target.getBoundingClientRect();
    openContext(event.target,bounds.left,bounds.bottom);
  });
  function showDrop(target?: Drop) {
    const edge = target?.placement?.edge ?? (target?.parent ? 'inside' : 'after');
    if (dropRow !== target?.row) dropRow?.removeAttribute('data-tree-drop');
    dropRow = target?.row;
    if (dropRow) dropRow.dataset.treeDrop = edge;
  }
  function endDrag() {
    motion.stop();
    dragging = undefined;
    dragSource?.removeAttribute('data-tree-dragging');
    dragSource = undefined;
    showDrop();
  }
  function dropAt(element: Element | null, y: number): Drop | undefined {
    if (!dragging || current !== instrument() || !element || !panel.contains(element)) return;
    if (element === panel || element === list) {
      const bounds = list.getBoundingClientRect();
      if (y < bounds.top || y >= bounds.bottom) return;
      element = document.elementFromPoint(bounds.left + bounds.width / 2, y);
    }
    if (!element || !list.contains(element)) return;
    const row = element.closest<HTMLElement>(rowSelector);
    if (!row) {
      if (element !== list) return;
      const first = list.firstElementChild;
      if (first && y < first.getBoundingClientRect().top) {
        const head = first.querySelector<HTMLElement>('.tree-folder-header') ?? first as HTMLElement;
        const key = treeRowKey(head);
        if (dragging.kind === 'drawing' ? dragging.ids.includes(head.dataset.objectId ?? '') :
            key === `${dragging.kind}:${dragging.id}`) return;
        return { row: head, parent: '', placement: { key, edge: 'before' } };
      }
      if (list.lastElementChild && y < list.lastElementChild.getBoundingClientRect().bottom) return;
      return { row: list, parent: '' };
    }
    const group = row.closest<HTMLElement>('[data-folder]');
    const folder = group?.dataset.folder ?? '';
    const heading = row.matches('.tree-folder-header');
    if (dragging.kind === 'drawing' && heading) return { row, parent: folder };
    // Indicators are independent of drawing group locks and visibility.
    if (dragging.kind === 'indicator' && group && folder && !heading) {
      return {row:group, parent:'', placement:{key:`folder:${folder}`, edge:'after'}};
    }
    if (dragging.kind === 'folder' && folder && !heading) return;
    const id = row.dataset.objectId;
    const key: TreeRoot | undefined = heading ? `folder:${folder}`
      : id ? `drawing:${id}` : row.dataset.indicatorId ? `indicator:${row.dataset.indicatorId}` : undefined;
    if (!key || (dragging.kind === 'drawing' ? id && dragging.ids.includes(id) : key === `${dragging.kind}:${dragging.id}`)) return;
    const bounds = row.getBoundingClientRect();
    const edge = y < bounds.top + bounds.height / 2 ? 'before' : 'after';
    return { row: heading && edge === 'after' ? group ?? row : row, parent: heading ? '' : folder,
      placement: { key, edge } };
  }
  list.addEventListener('dragstart', e => {
    if (!(e.target instanceof Element) || !e.dataTransfer || e.target.closest('input, .tree-folder-action')) return;
    endDrag();
    const row = e.target.closest<HTMLElement>(rowSelector);
    if (!row) return;
    const id = row.dataset.objectId;
    const folder = row.matches('.tree-folder-header') ? row.parentElement?.dataset.folder : undefined;
    if (folder) dragging = { kind: 'folder', id: folder };
    else if (row.dataset.indicatorId) dragging = { kind: 'indicator', id: row.dataset.indicatorId };
    else if (id) {
      const selected = selection();
      const ids = selected.has(id) ? [...list.querySelectorAll<HTMLElement>('[data-object-id]')]
        .map(row => row.dataset.objectId!).filter(key => selected.has(key)) : [id];
      dragging = { kind: 'drawing', ids };
    }
    else return;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-analogue-tree', folder ?? row.dataset.indicatorId ?? id!);
    dragSource = folder ? row.parentElement! : row;
    dragSource.setAttribute('data-tree-dragging', '');
    const previewRows = folder ? [row, ...dragSource.querySelectorAll<HTMLElement>('.tree-folder-children:not([hidden]) .object-row')]
      : dragging.kind === 'drawing' ? dragging.ids.map(key => nodes.get(key)!) : [row];
    motion.start(e.dataTransfer, previewRows);
  });
  function trackDrag(e: DragEvent) {
    if (!dragging) return;
    motion.track(e.clientX, e.clientY);
    if (!dropRow) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  }
  panel.addEventListener('dragenter', trackDrag);
  panel.addEventListener('dragover', trackDrag);
  panel.addEventListener('drop', e => {
    const active = dragging;
    const element = e.clientX || e.clientY ? document.elementFromPoint(e.clientX, e.clientY)
      : e.target instanceof Element ? e.target : null;
    const target = dropAt(element, e.clientY);
    endDrag();
    if (!active || !target) return;
    e.preventDefault();
    const scroll = panel.scrollTop;
    if (active.kind === 'drawing') {
      const record = rememberMove(active.ids);
      move(active.ids, target.parent, target.placement);
      record();
    } else {
      reorder(`${active.kind}:${active.id}`, target.placement);
      if (active.kind === 'folder') {
        const folder = layout.folders.find(f => f.id === active.id);
        if (folder) actions.select(memberIds(folder));
      }
    }
    panel.scrollTop = scroll;
  });
  document.addEventListener('dragend', endDrag, true);
  window.addEventListener('blur', endDrag);
  panel.addEventListener('dragleave', event => {
    if (dragging && (!(event.relatedTarget instanceof Node) || !panel.contains(event.relatedTarget))) motion.leave();
  });
  function flags(id: string) {
    syncLayout();
    return layout.folders.find(folder => folder.id === layout.parent[id]);
  }

  function prepareVisibility(ids: readonly string[]) {
    // Older versions stored a group-wide mask. Materialize it on the first visibility edit
    // so the other members stay hidden when the user shows a single drawing.
    const legacyFolders = new Set(ids.flatMap(id => {
      const folder = flags(id);
      return folder?.hidden ? [folder.id] : [];
    }));
    const changes = new Map<string, boolean>();
    if (legacyFolders.size) {
      for (const item of drawings) if (legacyFolders.has(layout.parent[item.id])) changes.set(item.id, true);
    }
    const owner = current;
    const replayGroup = legacyFolders.size ? (direction: 'undo' | 'redo') => {
      const target = owner === current ? layout : readLayout(owner);
      const next = { ...target, folders: target.folders.map(folder => legacyFolders.has(folder.id)
        ? { ...folder, hidden: direction === 'undo' } : folder) };
      preferences.setItem(layoutKey(owner), JSON.stringify(next));
      if (owner === current) layout = next;
    } : undefined;
    return { changes, replayGroup };
  }
  return {
    flags,
    prepareVisibility,
    rememberRemovalOrder,
    setIndicators(items: readonly TreeIndicator[]) {
      syncLayout();
      indicators = items;
      arrange();
    },
    render(items: readonly Drawing[], rows: Map<string, { row: HTMLElement }>) {
      syncLayout();
      drawings = items;
      nodes = new Map(items.map(item => [item.id, rows.get(item.id)!.row]));
      const active = selection().size;
      groupButton.disabled = hideButton.disabled = removeButton.disabled = !active;
      arrange();
    }
  };
}
