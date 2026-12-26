import { translate as uiText } from './i18n.ts';
import { preferences } from './preferences.ts';
type Position = { x: number; y: number };
type Placement = { position: Position; visible: boolean };
const placementKey = 'favorite-toolbar-placement';
const defaultPosition = { x: 0.49, y: 0.14 };
const clamp = (value: number) => Math.max(0, Math.min(1, value));

function loadPlacement(): Placement {
  try {
    const saved = JSON.parse(preferences.getItem(placementKey) ?? 'null') as Partial<Placement> | null;
    if (!saved) return { position: defaultPosition, visible: true };
    const point = saved?.position;
    return {
      position: point && Number.isFinite(point.x) && Number.isFinite(point.y)
        ? { x: clamp(point.x), y: clamp(point.y) } : defaultPosition,
      visible: saved?.visible !== false
    };
  } catch { return { position: defaultPosition, visible: true }; }
}

export function mountFavoriteToolbar(): void {
  const strip = document.getElementById('favorites')!;
  const rack = document.getElementById('favorites-rack')!;
  const grip = document.getElementById('favorites-move')!;
  const toggle = document.getElementById('favorites-toggle')!;
  const selection=document.getElementById('object-toolbar')!;
  function separateBars(){
    if(selection.hidden||selection.style.left)return;
    const rect=rack.getBoundingClientRect();
    const bar=selection.getBoundingClientRect();
    const base=selection.offsetParent?.getBoundingClientRect();
    if(!base)return;
    const top=base.top+33;
    const overlap=!rack.hidden&&rect.right>bar.left&&rect.left<bar.right&&rect.bottom>=top&&rect.top<top+bar.height;
    const y=overlap?rect.bottom-base.top+6:33;
    selection.style.top=y+'px';
  }
  const margin = 2;
  const state = loadPlacement();
  let drag: { id: number; x: number; y: number; offsetX: number; offsetY: number; prior: Position; moved: boolean } | undefined;

  function travel() {
    return {
      x: Math.max(0, window.innerWidth - rack.offsetWidth - margin * 2),
      y: Math.max(0, window.innerHeight - rack.offsetHeight - margin * 2)
    };
  }

  function render(): void {
    rack.hidden = !state.visible || !strip.childElementCount;
    toggle.setAttribute('aria-pressed', String(!rack.hidden));
    toggle.title = !strip.childElementCount ? uiText('Добавить инструменты в избранное') :
      rack.hidden ? uiText('Показать избранные инструменты рисования') : uiText('Скрыть избранные инструменты рисования');
    toggle.setAttribute('aria-label', toggle.title);
    if (!rack.hidden) {
      const bounds = travel();
      const left = margin + bounds.x * state.position.x;
      let top = margin + bounds.y * state.position.y;
      // Keep native Windows caption buttons clear without restricting the chart header.
      const tabs = document.querySelector('.tab-strip')?.getBoundingClientRect();
      if (tabs && left + rack.offsetWidth > tabs.right) top = Math.max(top, tabs.bottom);
      rack.style.left = left + 'px';
      rack.style.top = top + 'px';
    }
    separateBars();
  }

  function save(): void { preferences.setItem(placementKey, JSON.stringify(state)); }

  function capture(pointerId: number): void {
    try { grip.setPointerCapture(pointerId); } catch { /* Window listeners also follow the drag. */ }
  }

  grip.addEventListener('pointerdown', event => {
    if (drag || event.button !== 0) return;
    const rect = rack.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
      offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, prior: state.position, moved: false };
    capture(event.pointerId);
  });

  function move(event: PointerEvent): void {
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
    drag.moved = true;
    const bounds = travel();
    state.position = {
      x: bounds.x ? clamp((event.clientX - drag.offsetX - margin) / bounds.x) : 0,
      y: bounds.y ? clamp((event.clientY - drag.offsetY - margin) / bounds.y) : 0
    };
    render();
  }

  function finish(event?: PointerEvent): void {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    if (event?.type === 'pointerup' && drag.moved) {
      move(event);
      save();
    } else if (drag.moved) state.position = drag.prior;
    drag = undefined;
    render();
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  window.addEventListener('blur', () => finish());

  grip.addEventListener('keydown', event => {
    if (event.key === 'Home') {
      event.preventDefault();
      state.position = defaultPosition;
      render();
      save();
      return;
    }
    const arrows: Record<string, Position> = {
      ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }
    };
    const delta = arrows[event.key];
    if (!delta) return;
    event.preventDefault();
    const position = state.position;
    state.position = { x: clamp(position.x + delta.x * 0.06), y: clamp(position.y + delta.y * 0.06) };
    render();
    save();
    grip.focus({ preventScroll: true });
  });
  strip.addEventListener('favorites-changed', event => {
    if ((event as CustomEvent<boolean>).detail) state.visible = true;
    render();
    save();
  });
  toggle.addEventListener('click', () => {
    if (!strip.childElementCount) {
      document.getElementById('tools-menu-button')!.click();
      return;
    }
    state.visible = !state.visible;
    render();
    save();
  });
  window.addEventListener('resize', render);
  new ResizeObserver(render).observe(rack);
  new ResizeObserver(separateBars).observe(selection);
  render();
}
