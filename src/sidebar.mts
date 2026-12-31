import { translate as uiText, phrase as uiPhrase } from './i18n.ts';
import { preferences } from './preferences.ts';
export function mountSidebar(workspace: HTMLElement) {
  const tabs = [...workspace.querySelectorAll<HTMLButtonElement>('.sidebar-tabs [role="tab"]')];
  const divider = workspace.querySelector<HTMLElement>('#sidebar-divider')!;
  const rail = workspace.querySelector<HTMLElement>('.sidebar-tabs')!;
  const sidebar = workspace.querySelector<HTMLElement>('#workspace-sidebar')!;
  const heading = workspace.querySelector<HTMLElement>('#sidebar-title')!;
  const main = workspace.querySelector<HTMLElement>('main')!;
  const header = document.querySelector<HTMLElement>('.app-header')!;
  const toggle = document.querySelector<HTMLButtonElement>('#sidebar-toggle')!;
  const close = workspace.querySelector<HTMLButtonElement>('#sidebar-close')!;
  const backdrop = workspace.querySelector<HTMLElement>('#sidebar-backdrop')!;
  const phoneMax=document.documentElement.hasAttribute('data-web')?599:700;
  const compact = window.matchMedia(`(max-width: ${phoneMax}px), (max-width: 1000px) and (max-height: 520px)`);
  const widthKey = 'sidebar-width';
  const visibilityKey = 'sidebar-visible';
  const panelKey = 'sidebar-panel';
  const minWidth = 244;
  const defaultWidth = 280;
  const maxWidth = 520;
  const minChartWidth = 440;
  const savedWidth = Number(preferences.getItem(widthKey));
  let preferredWidth = savedWidth > 0 && Number.isFinite(savedWidth) ? savedWidth : defaultWidth;
  let visibleWidth = preferredWidth;
  let drag: { id: number; startX: number; startWidth: number } | undefined;
  const narrowTablet = document.documentElement.hasAttribute('data-web') && matchMedia('(max-width: 800px)').matches;
  const savedVisibility = preferences.getItem(visibilityKey);
  let desktopVisible = savedVisibility === null ? !narrowTablet : savedVisibility !== 'false';
  let drawerVisible = false;
  let activeTab = tabs.find(tab => tab.id === preferences.getItem(panelKey)) ?? tabs[0];
  const isVisible = () => compact.matches ? drawerVisible : desktopVisible;

  function renderVisibility(): void {
    toggle.hidden = !compact.matches;
    const visible = isVisible();
    const modal = compact.matches && visible;
    workspace.dataset.sidebarVisible = String(visible);
    toggle.setAttribute('aria-expanded', String(visible));
    toggle.setAttribute('aria-label', visible ? uiText('Скрыть боковую панель') : uiText('Показать боковую панель'));
    toggle.title = visible ? uiText('Скрыть боковую панель') : uiText('Показать боковую панель');
    sidebar.inert = compact.matches && !visible;
    main.inert = modal;
    header.inert = modal;
    document.querySelector<HTMLElement>('.chart-titlebar')!.inert = modal;
    backdrop.hidden = !modal;
    if (modal) {
      sidebar.setAttribute('role', 'dialog');
      sidebar.setAttribute('aria-modal', 'true');
    } else {
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
    }
    for (const button of tabs) {
      const selected = button === activeTab;
      button.setAttribute('aria-selected', String(visible && selected));
      button.tabIndex = selected ? 0 : -1;
      document.getElementById(button.getAttribute('aria-controls')!)!.hidden = !(visible && selected);
    }
    heading.textContent = activeTab.getAttribute('aria-label');
  }

  function setVisible(visible: boolean, moveFocus = false): void {
    const openingDesktop = !compact.matches && visible && !desktopVisible;
    const openingDrawer = compact.matches && visible && !drawerVisible;
    if (compact.matches) drawerVisible = visible;
    else {
      desktopVisible = visible;
      preferences.setItem(visibilityKey, String(visible));
    }
    renderVisibility();
    if (openingDesktop && !drag) render(preferredWidth);
    if (openingDrawer) close.focus();
    else if (!visible && moveFocus) (compact.matches ? toggle : activeTab).focus();
  }

  toggle.addEventListener('click', () => setVisible(toggle.getAttribute('aria-expanded') !== 'true'));
  close.addEventListener('click', () => setVisible(false, true));
  backdrop.addEventListener('click', () => setVisible(false, true));
  sidebar.addEventListener('click', event => {
    if (compact.matches && event.target instanceof Element && event.target.closest('.asset')) setVisible(false, true);
  });
  sidebar.addEventListener('keydown', event => {
    if (!compact.matches || !drawerVisible || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      setVisible(false, true);
    } else if (event.key === 'Tab') {
      const controls = [...sidebar.querySelectorAll<HTMLElement>('button, input, select, summary, [tabindex="0"]')]
        .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length);
      const target = event.shiftKey && document.activeElement === controls[0] ? controls.at(-1)
        : !event.shiftKey && document.activeElement === controls.at(-1) ? controls[0] : undefined;
      if (target) { event.preventDefault(); target.focus(); }
    }
  });
  compact.addEventListener('change', () => {
    const focusWasInSidebar = sidebar.contains(document.activeElement);
    drawerVisible = false;
    renderVisibility();
    if (focusWasInSidebar && (compact.matches || !desktopVisible)) (compact.matches ? toggle : activeTab).focus();
  });
  renderVisibility();

  function selectPanel(tab: HTMLButtonElement): void {
    if (tab === activeTab) return;
    activeTab = tab;
    preferences.setItem(panelKey, tab.id);
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => {
      const opening = !isVisible() || tab !== activeTab;
      selectPanel(tab);
      setVisible(opening, compact.matches);
    });
    tab.addEventListener('keydown', event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const offset = event.key === 'ArrowUp' ? -1 : 1;
      const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1]
        : tabs[(index + offset + tabs.length) % tabs.length];
      selectPanel(next);
      renderVisibility();
      next.focus();
    });
  }

  function availableWidth(): number {
    return Math.max(minWidth, Math.min(maxWidth, workspace.clientWidth - minChartWidth - rail.offsetWidth - divider.offsetWidth));
  }

  function render(width: number): void {
    const max = availableWidth();
    visibleWidth = Math.round(Math.max(minWidth, Math.min(max, width)));
    workspace.style.setProperty('--sidebar-width', `${visibleWidth}px`);
    divider.setAttribute('aria-valuemin', String(minWidth));
    divider.setAttribute('aria-valuemax', String(max));
    divider.setAttribute('aria-valuenow', String(visibleWidth));
    divider.setAttribute('aria-valuetext', uiPhrase`${visibleWidth} пикс.`);
  }

  function saveWidth(): void {
    preferredWidth = visibleWidth;
    preferences.setItem(widthKey, String(preferredWidth));
  }

  divider.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    divider.focus();
    drag = { id: event.pointerId, startX: event.clientX, startWidth: visibleWidth };
    workspace.classList.add('resizing-sidebar');
    try { divider.setPointerCapture(event.pointerId); } catch { /* Window listeners still track the drag. */ }
  });
  window.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) render(drag.startWidth + drag.startX - event.clientX);
  });

  function endDrag(save: boolean): void {
    if (!drag) return;
    if (save && drag.startWidth !== visibleWidth) saveWidth();
    else render(preferredWidth);
    drag = undefined;
    workspace.classList.remove('resizing-sidebar');
  }

  function finish(event: PointerEvent): void {
    if (drag?.id !== event.pointerId) return;
    if (event.type === 'pointerup') render(drag.startWidth + drag.startX - event.clientX);
    endDrag(event.type === 'pointerup');
  }
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  window.addEventListener('blur', () => endDrag(false));
  divider.addEventListener('lostpointercapture', finish);
  divider.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const step = event.shiftKey ? 48 : 12;
    render(event.key === 'Home' ? minWidth : event.key === 'End' ? availableWidth()
      : visibleWidth + (event.key === 'ArrowLeft' ? step : -step));
    saveWidth();
  });

  render(preferredWidth);
  new ResizeObserver(() => { if (!drag) render(preferredWidth); }).observe(workspace);
  return {
    openObjects() {
      const tab = tabs.find(button => button.id === 'objects-tab');
      if (!tab) return;
      selectPanel(tab);
      setVisible(true);
      if (!compact.matches) tab.focus({preventScroll:true});
    }
  };
}
