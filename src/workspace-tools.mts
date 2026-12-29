import { touchWeb } from './input-focus.mts';
import { preferences } from './preferences.ts';
import { supportsAlert } from './drawing-alert.ts';
import { ChartDrawings, drawingSeries } from './drawings.mts';
import { mountDrawingSaves } from './drawing-save.mts';
import { mountRuler } from './chart-ruler.mts';
import { pricePane, pricePlotOffset, type DrawingSnap } from './drawing-magnet.mts';
import { installDrawingTouch } from './drawing-touch.mts';
import { DRAWING_TOOLS, drawingFigures, intersectsDrawing } from './drawing-tools.ts';
import { addedDrawings, drawingGroups, isAddedDrawing, type DrawingGroup } from './drawing-catalog.ts';
import { readGroupTools, toolGroup, toolSection } from './drawing-groups.ts';
import { isAttachmentDrawing } from './drawing-attachment.ts';
import { chooseDrawingImage, choosePublication } from './chart-attachments.mts';
import { copyPrice } from './clipboard.ts';
import { translate, translate as uiText, phrase as uiPhrase } from './i18n.ts';
import { drawingUsesSeries } from './drawing-geometry.ts';
import { DEFAULT_DRAWING_STYLE, isFreehand, isMultiPointDrawing, type Drawing, type DrawingCloseApi, type DrawingKind, type Instrument, type Interval, type DrawingStoreApi } from './model.ts';
import { mountDrawingProperties } from './drawing-properties.mts';
import { lastStyle, mountTemplates } from './drawing-templates.mts';
import { mountSelectionBar } from './selection-bar.mts';
import { setSwatch, swatchColor } from './drawing-palette.mts';
import { DEFAULT_POSITION_SETTINGS, DEFAULT_POSITION_STYLE, isPositionKind, positionSpec } from './position.ts';
import type { Chart } from 'klinecharts';
import { actionIcon, toolIcon } from './chart-icons.mts';
import { mountObjectTree } from './object-tree.mts';
import { mountZoneTextEditor } from './zone-text-editor.mts';
import { mountChartTextEditor } from './chart-text-editor.mts';
import { noteStyle } from './drawing-settings.ts';
import { preferNavigation, type HistoryDirection } from './chart-history.mts';

const get = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;
const tools = new Map(DRAWING_TOOLS.map(tool => [tool.id, tool]));
const drawingName = (drawing: Drawing) => drawing.name || tools.get(drawing.kind)?.label || drawing.kind;
const drawingShortcuts = {
  KeyT: 'trend', KeyH: 'level', KeyV: 'verticalLine', KeyC: 'crossLine', KeyF: 'fibRetracement'
} as const satisfies Record<string, DrawingKind>;
const arrowDirections = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as const;

function initialFavorites(): Set<DrawingKind> {
  try {
    const saved: unknown = JSON.parse(preferences.getItem('drawing-favorites') ?? 'null');
    if (Array.isArray(saved)) return new Set(saved.filter(value => tools.has(value)));
  } catch { /* Recover preferences by using the default tools. */ }
  return new Set<DrawingKind>();
}

export function mountDrawingWorkspace(
  chart: Chart,
  api: DrawingStoreApi,
  closeApi: DrawingCloseApi,
  canDraw: () => boolean,
  report: (error: unknown) => void,
  instrument: () => Instrument,
  interval: () => Interval,
  navigation: {
    tab: () => string | undefined;
    order: (direction: HistoryDirection) => number | undefined;
    replay: (direction: HistoryDirection) => void;
    drawingsReady: () => Promise<void>;
    drawingRecorded: (instrument: Instrument) => void;
    drawingAlert:(drawing:Drawing)=>void;
  }
) {
  const favorites = initialFavorites();
  const toolbar = get('object-toolbar');
  const toolMenu = get('tools-menu');
  const toolSearch = get<HTMLInputElement>('tool-search');
  const menuButton = get<HTMLButtonElement>('tools-menu-button');
  const drawingOptions = get('drawing-options-menu');
  const optionsButton = document.querySelector<HTMLButtonElement>('.rail-options-button')!;
  const toolGroups = document.createElement('div');
  toolGroups.id = 'tool-groups';
  document.querySelector('.rail-spacer')!.before(toolGroups);
  const groupButtons = new Map<DrawingGroup,{ primary:HTMLButtonElement; list:HTMLButtonElement }>();
  const lastTools = readGroupTools(preferences.getItem('drawing-group-tools'));
  let openGroup: DrawingGroup | undefined;
  let lastMenuTrigger = optionsButton;
  const snap = get<HTMLSelectElement>('drawing-snap');
  const rulerButton = get<HTMLButtonElement>('ruler-tool');
  const visibility = get<HTMLButtonElement>('drawing-visibility');
  const chartHost = get('chart');
  const undo = get<HTMLButtonElement>('drawing-undo');
  const redo = get<HTMLButtonElement>('drawing-redo');
  function keepPlacementOnPlot(event: MouseEvent | TouchEvent) {
    if (activeTool === 'pointer' && !ruler.active) return;
    const position = 'touches' in event ? event.touches[0] : event;
    const plot = chart.getDom('candle_pane', 'main')?.getBoundingClientRect();
    if (!plot || !position) return;
    if (position.clientX < plot.left || position.clientX >= plot.right ||
        position.clientY < plot.top || position.clientY >= plot.bottom) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (isFreehand(activeTool) && ('touches' in event ? event.touches.length === 1 : event.button === 0)) {
      drawings.startMarkerStroke();
    }
  }
  chartHost.addEventListener('mousedown', keepPlacementOnPlot, true);
  chartHost.addEventListener('touchstart', keepPlacementOnPlot, { capture:true, passive:false });
  const stroke = get<HTMLInputElement>('object-stroke');
  const fill = get<HTMLInputElement>('object-fill');
  const textColor = get<HTMLInputElement>('object-text-color');
  const crossing = get<HTMLButtonElement>('object-crossing');
  const width = get<HTMLSelectElement>('object-width');
  const dash = get<HTMLSelectElement>('object-dash');
  const noteSize = document.createElement('input');
  noteSize.id = 'object-note-size';
  noteSize.type = 'number';
  noteSize.min = '8'; noteSize.max = '30'; noteSize.step = '1';
  noteSize.setAttribute('aria-label',uiText('Размер текста'));
  noteSize.title = uiText('Размер текста');
  noteSize.hidden = true;
  get('edit-object').before(noteSize);
  const lock = get<HTMLButtonElement>('object-lock');
  const hide = get<HTMLButtonElement>('object-hide');
  const run = (action: Promise<unknown>) => void action.catch(report);
  let activeTool: DrawingKind | 'pointer' = 'pointer';
  let selected: Drawing | undefined;
  let plotPress: { x: number; y: number; touch: boolean; started: number } | undefined;
  type PositionPress = { id: string; x: number; y: number };
  let positionTouch: (PositionPress & { finger: number; moving?:boolean }) | undefined;
  let aimed:{id:string;pageX:number;pageY:number}|undefined;
  let previewFrame:number|undefined;
  function clearAim(){
    if(previewFrame!==undefined) cancelAnimationFrame(previewFrame);
    previewFrame=undefined;
    aimed=undefined;
  }
  let positionMouse: PositionPress | undefined;
  mountSelectionBar(toolbar);
  const positionInk = (role: 'risk' | 'reward', title: string) => {
    const label = document.createElement('label');
    label.className = 'object-color'; label.title = title;
    const input = document.createElement('input');
    input.type = 'color'; input.id = 'object-' + role; input.setAttribute('aria-label', title);
    label.append(input); width.before(label);
    input.addEventListener('change', () => run(drawings.update({ style: {
      [role + 'Color']: swatchColor(input, selected?.style?.fillOpacity ?? DEFAULT_POSITION_STYLE.fillOpacity)
    } })));
    return input;
  };
  const rewardInk = positionInk('reward',uiText('Цвет зоны прибыли'));
  const riskInk = positionInk('risk',uiText('Цвет зоны риска'));
  const closeTemplates = mountTemplates(get<HTMLButtonElement>('object-templates'), () => {
    const item = selected;
    if (!item) return;
    return { kind: item.kind, read: () => ({
      style: { ...DEFAULT_DRAWING_STYLE, ...(isPositionKind(item.kind) ? DEFAULT_POSITION_STYLE : item.kind === 'note' ? noteStyle : {}), ...item.style },
      position: item.position, text: item.kind === 'note' ? undefined : item.text
    }), apply: preset => drawings.update(preset, item.id) };
  });
  const placeExact = actionButton(openExactPlacement);
  placeExact.id = 'position-place-exact';
  placeExact.hidden = true;
  const finishTouch = actionButton(() => { if (!drawings.finishDrawing()) drawings.cancel(); });
  finishTouch.id = 'touch-finish-drawing';
  finishTouch.hidden = true;
  const placement = document.createElement('p');
  placement.className = 'position-placement';
  placement.setAttribute('role', 'status');
  placement.hidden = true;
  chartHost.before(placement);

  function setTool(tool: DrawingKind | 'pointer'): void {
    activeTool = tool;
    clearAim();
    positionTouch = positionMouse = undefined;
    ruler.clear();
    document.querySelectorAll<HTMLButtonElement>('button[data-tool]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.tool === tool));
    });
    chartHost.classList.toggle('drawing', tool !== 'pointer');
    const position = tool !== 'pointer' && isPositionKind(tool);
    placeExact.hidden = tool === 'pointer' || isFreehand(tool) || isAttachmentDrawing(tool);
    placement.hidden = finishTouch.hidden = tool === 'pointer';
    finishTouch.textContent = isFreehand(tool) || isMultiPointDrawing(tool) ? uiText('Готово') : uiText('Отмена');
    if (tool !== 'pointer') {
      if(touchWeb() && !isFreehand(tool) && tool!=='note') queueMicrotask(()=>{
        if(activeTool!==tool || drawings.touchPlacementId) return;
        const bounds=chart.getDom(pricePane,'main')?.getBoundingClientRect();
        if(!bounds || !bounds.width || !bounds.height) return;
        const id=drawings.beginPositionTouch() ?? drawings.beginStepTouch();
        if(!id) return;
        drawings.previewTouchPoint(bounds.left+window.scrollX+bounds.width/2,bounds.top+window.scrollY+bounds.height/2);
        placement.textContent=document.documentElement.lang==='ru'?'Ведите пальцем для предпросмотра, коснитесь для установки':'Drag to preview, tap to place';
      });
      placeExact.textContent = position ? uiText('Задать уровни позиции') : uiText('Задать координаты объекта');
      placeExact.dataset.label = position ? uiText('Уровни') : uiText('Точки');
      placeExact.title = placeExact.textContent;
      placement.textContent = isFreehand(tool) ? uiText('Рисуйте, удерживая левую кнопку мыши. Правая кнопка или Esc завершает работу.')
        : tool === 'note' ? uiText('Нажмите на график и введите текст.') : position
        ? (document.documentElement.lang==='ru'?'Нажмите на график, чтобы поставить позицию.':'Click the chart to place the position.')
        : uiText('Укажите точки на графике или нажмите Enter для ввода координат.');
    }
  }

  const { open } = mountDrawingProperties({
    save: (item, values, placement) => placement ? drawings.commitExactPlacement(item.id, values) : drawings.update(values, item.id),
    preview: (item, values) => drawings.preview(item.id, values),
    clearPreview: item => drawings.clearPreview(item.id),
    instrument
  });
  function openExactPlacement(): void {
    if (activeTool === 'pointer' || isFreehand(activeTool) || isAttachmentDrawing(activeTool) || !canDraw()) return;
    const active = document.activeElement;
    const focus = active instanceof HTMLElement && active !== placeExact && active.checkVisibility() ? active : chartHost;
    const draft = drawings.beginExactPlacement(activeTool);
    if (draft) open(draft, { focus });
  }
  function editObject(item: Drawing) {
    run(drawings.latestSelected(item.id).then(latest => { if (latest) open(latest); }));
  }
  const chartText = mountChartTextEditor(chart, chartHost);
  const saves = mountDrawingSaves(get('drawing-save-status'), closeApi, report);
  const webTools=document.documentElement.hasAttribute('data-web');
  const drawings: ChartDrawings = new ChartDrawings(chart, {
    drawings: instrument => api.drawings(instrument),
    saveDrawing: (instrument, drawing) => saves.persist(() => api.saveDrawing(instrument, drawing).then(()=>{window.dispatchEvent(new Event("ts-workspace-change"))})),
    applyDrawings: (instrument, batch) => saves.persist(() => api.applyDrawings(instrument, batch).then(()=>{window.dispatchEvent(new Event("ts-workspace-change"))}))
  }, setTool, () => {}, chartText.open, report, renderObjects, editObject, {
    defaults: lastStyle, interval, cancelNote: chartText.cancel,
    rememberStyle: item => preferences.setItem('drawing-last:' + item.kind, JSON.stringify({ style:item.style, position:item.position })),
    onHistoryChange: (canUndo, canRedo) => {
      const step=webTools && drawings.draftHistory;
      if (step) {
        undo.disabled=!step.undo;
        redo.disabled=!step.redo;
        return;
      }
      undo.disabled = !canUndo && navigation.order('undo') === undefined;
      redo.disabled = !canRedo && navigation.order('redo') === undefined;
    },
    onHistoryRecord: navigation.drawingRecorded,
    groupFlags: id => tree.flags(id),
    prepareVisibility: ids => tree.prepareVisibility(ids),
    rememberRemovalOrder: () => tree.rememberRemovalOrder(),
    onPlotDrawingClick: () => { plotPress = undefined; }
  });
  const ruler = mountRuler(chart, () => drawings.magnetMode, active => {
    rulerButton.setAttribute('aria-pressed', String(active));
    chartHost.classList.toggle('drawing', active || activeTool !== 'pointer');
  });
  function startRuler() {
    if (!canDraw()) return;
    showTools(false);
    drawings.deselect();
    ruler.start(positionSpec(instrument()).tickSize);
  }
  rulerButton.querySelector('span')!.innerHTML = actionIcon('ruler');
  const textTool = toolButton('note',uiText('Текст'),false);
  textTool.id = 'chart-text-tool';
  rulerButton.before(textTool);
  rulerButton.addEventListener('click', () => {
    if (ruler.active) ruler.clear();
    else startRuler();
  });
  const updateZoneText = mountZoneTextEditor(chart, chartHost.parentElement!, (id,text) => drawings.update(item => ({
    text, ...(text && item.style?.labels === false ? {style:{labels:true}} : {})
  }),id),draft => drawings.previewZoneText(draft),report);
  let historyQueue = Promise.resolve();
  function replayHistory(direction: HistoryDirection): void {
    clearAim();
    if (webTools && drawings.replayDraft(direction)) return;
    const tab = navigation.tab();
    const action = historyQueue.then(async () => {
      await drawings.whenIdle();
      if (tab !== navigation.tab()) return;
      if (preferNavigation(direction, navigation.order(direction), drawings.historyOrder(direction))) {
        navigation.replay(direction);
        return;
      }
      const current = instrument();
      await navigation.drawingsReady();
      if (tab === navigation.tab() && current === instrument()) await drawings.replay(direction);
    });
    historyQueue = action.catch(report);
  }
  undo.addEventListener('click', () => replayHistory('undo'));
  redo.addEventListener('click', () => replayHistory('redo'));
  run(saves.watch(async () => {
    // History actions can enqueue a drawing write after waiting for earlier work.
    for (;;) {
      const history = historyQueue;
      await history;
      const writes = drawings.whenIdle();
      await writes;
      if (history === historyQueue && writes === drawings.whenIdle()) return;
    }
  }));
  toolGroups.after(placeExact,finishTouch);
  const duplicate = actionButton(() => run(drawings.duplicate()));
  duplicate.id = 'duplicate-object';
  duplicate.textContent = uiText('Создать копию');
  const copyLink = actionButton(()=>{
    if (selected?.kind==='chartPublication' && selected.attachment) run(copyPrice(selected.attachment));
  });
  copyLink.id = 'copy-publication-link';
  copyLink.textContent = uiText('Копировать ссылку публикации');
  copyLink.hidden = true;
  get('object-more-menu').append(duplicate,copyLink);

  const savedSnap = preferences.getItem('drawing-snap');
  const snapIndicator = get('drawing-snap-mode');
  const snapModeText = { off: uiText('Выкл.'), weak: uiText('Слаб.'), strong: uiText('Сильн.') };

  function updateSnapIndicator(): void {
    const mode = drawings.magnetMode;
    if (snapIndicator.dataset.mode === mode) return;
    snapIndicator.dataset.mode = mode;
    snapIndicator.textContent = snapModeText[mode];
  }

  function setTemporarySnap(active: boolean): void {
    drawings.setTemporarySnap(active);
    updateSnapIndicator();
  }

  snap.value = savedSnap === 'weak' || savedSnap === 'strong' ? savedSnap : 'off';
  drawings.setSnapMode(snap.value as DrawingSnap);
  updateSnapIndicator();
  snap.addEventListener('change', () => {
    drawings.setSnapMode(snap.value as DrawingSnap);
    preferences.setItem('drawing-snap', snap.value);
    updateSnapIndicator();
  });

  function setDrawingsHidden(hidden: boolean): void {
    drawings.setDrawingsHidden(hidden);
    const label = hidden ? uiText('Показать объекты на графике') : uiText('Скрыть объекты на графике');
    visibility.title = `${label} (Ctrl+Alt+H)`;
    visibility.setAttribute('aria-label', label);
    visibility.setAttribute('aria-pressed', String(hidden));
  }
  setDrawingsHidden(false);
  visibility.addEventListener('click', () => setDrawingsHidden(!drawings.areDrawingsHidden));

  function activateDrawing(kind: DrawingKind,attachment?:string,icon?:string): void {
    if (!canDraw()) return;
    if (drawings.areDrawingsHidden) setDrawingsHidden(false);
    const group = toolGroup(kind);
    if (group && lastTools[group] !== kind) {
      lastTools[group] = kind;
      preferences.setItem('drawing-group-tools',JSON.stringify(lastTools));
      paintGroup(group);
    }
    drawings.draw(kind,attachment,icon);
  }

  function beginDrawing(kind: DrawingKind): void {
    if (!canDraw()) return;
    if(kind==='chartIcon'){
      const owner=instrument();
      const dialog=document.createElement('dialog');
      dialog.className='drawing-symbols';
      const ru=document.documentElement.lang==='ru';
      const title=document.createElement('strong');
      title.textContent=ru?'Значки и эмодзи':'Icons and emoji';
      dialog.setAttribute('aria-label',title.textContent);
      const close=document.createElement('button');
      close.textContent='×';
      close.setAttribute('aria-label',ru?'Закрыть':'Close');
      close.onclick=()=>dialog.close();
      dialog.append(title,close);
      const symbols='★ ✓ ✕ ! ? ⚠ ↗ ↘ ↑ ↓ ▲ ▼ ● ◆ ■ ✦ ⬆️ ⬇️ 🟢 🔴 🟡 🔵 🟣 🟠 🚀 🔥 🎯 ⚡ 💡 📌 ⏰ 🔔 🐂 🐻 💎 💰 🏆 📈 📉 👀 👍 👎 🛑 ✅ ❌ ⌛ 🟩 🟥';
      for(const symbol of symbols.split(' ')){
        const button=document.createElement('button');
        button.textContent=symbol;
        button.onclick=()=>{
          dialog.close();
          if(owner===instrument())activateDrawing(kind,undefined,symbol);
        };
        dialog.append(button);
      }
      dialog.onclose=()=>dialog.remove();
      document.body.append(dialog);
      dialog.showModal();
      return;
    }
    if (!isAttachmentDrawing(kind)) {
      activateDrawing(kind);
      return;
    }
    const owner=instrument();
    const choose = kind === 'chartImage' ? chooseDrawingImage : choosePublication;
    run(choose().then(attachment=>{
      if (attachment && owner===instrument()) activateDrawing(kind,attachment);
    }));
  }

  function paintGroup(group: DrawingGroup) {
    const controls = groupButtons.get(group);
    if (!controls) return;
    const tool = tools.get(lastTools[group])!;
    const { primary } = controls;
    primary.dataset.tool = tool.id;
    primary.innerHTML = toolIcon(tool.id);
    primary.title = tool.label;
    primary.setAttribute('aria-label',tool.label);
    primary.setAttribute('aria-pressed',String(activeTool===tool.id));
  }

  for (const group of Object.keys(drawingGroups) as DrawingGroup[]) {
    const item = document.createElement('div');
    item.className = 'tool-group-control';
    item.dataset.drawGroup = group;
    const primary = document.createElement('button');
    primary.type = 'button';
    primary.className = 'tool-group-current';
    primary.addEventListener('click',()=>{
      showTools(false);
      beginDrawing(lastTools[group]);
    });
    const list = document.createElement('button');
    list.type = 'button';
    list.className = 'tool-group-options';
    list.textContent = '›';
    list.title = translate(drawingGroups[group]);
    list.setAttribute('aria-label',list.title);
    list.setAttribute('aria-controls',toolMenu.id);
    list.setAttribute('aria-expanded','false');
    list.addEventListener('click',()=>showTools(toolMenu.hidden || openGroup!==group,group,list));
    groupButtons.set(group,{primary,list});
    paintGroup(group);
    item.append(primary,list);
    toolGroups.append(item);
  }

  const syncSnap = (event: PointerEvent) => setTemporarySnap(event.ctrlKey && !event.altKey);
  chartHost.addEventListener('pointerdown', syncSnap, true);
  chartHost.addEventListener('pointermove', syncSnap, true);
  document.addEventListener('keyup', event => {
    if (event.key === 'Control') setTemporarySnap(false);
  });
  window.addEventListener('blur', () => setTemporarySnap(false));

  function showTools(open: boolean, group?: DrawingGroup, trigger = optionsButton): void {
    if (!open && toolMenu.hidden) return;
    const changed = openGroup !== group || (!open && toolSearch.value !== '');
    openGroup = open ? group : undefined;
    if (changed) toolSearch.value = '';
    if (open) lastMenuTrigger = trigger;
    toolMenu.hidden = !open;
    menuButton.setAttribute('aria-expanded',String(open && group===undefined));
    for (const [id,buttons] of groupButtons) buttons.list.setAttribute('aria-expanded',String(open && group===id));
    const title = toolMenu.querySelector('strong');
    if (title) title.textContent = translate(openGroup ? drawingGroups[openGroup] : uiText('Инструменты рисования'));
    toolSearch.hidden = open && group!==undefined;
    renderToolList();
  }

  function toolButton(kind: DrawingKind, label: string, fullLabel: boolean): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.tool = kind;
    const code = Object.entries(drawingShortcuts).find(([, tool]) => tool === kind)?.[0];
    const shortcut = kind === 'zone' ? 'Alt+Shift+R' : code ? `Alt+${code.at(-1)}` : '';
    button.title = shortcut ? `${label} (${shortcut})` : label;
    button.setAttribute('aria-label', label);
    if (shortcut) button.setAttribute('aria-keyshortcuts', shortcut);
    button.setAttribute('aria-pressed', String(activeTool === kind));
    const icon = document.createElement('span');
    icon.className = 'object-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = toolIcon(kind);
    button.append(icon);
    if (fullLabel) {
      button.append(label);
      if (shortcut) {
        const key = document.createElement('kbd');
        key.textContent = shortcut;
        button.append(key);
      }
    }
    button.addEventListener('click', event => {
      showTools(false);
      beginDrawing(kind);
      if (event.detail === 0 && fullLabel && activeTool === kind) chartHost.focus();
    });
    return button;
  }

  // Reorder only the buttons. The grip still moves the whole rack.
  const strip = get('favorites');
  function persistFavorites() {
    favorites.clear();
    for(const node of strip.querySelectorAll<HTMLElement>('[data-tool]'))favorites.add(node.dataset.tool as DrawingKind);
    preferences.setItem('drawing-favorites',JSON.stringify([...favorites]));
  }
  strip.addEventListener('keydown',event=>{
    if(!event.altKey||!event.key.startsWith('Arrow')||!(event.target instanceof HTMLButtonElement))return;
    event.preventDefault();event.stopPropagation();
    const next=event.key==='ArrowRight'||event.key==='ArrowDown';
    const button=event.target;
    const adjacent=next?button.nextElementSibling:button.previousElementSibling;
    if(!adjacent)return;
    if(next)adjacent.after(button);else adjacent.before(button);
    persistFavorites();button.focus();button.scrollIntoView({block:'nearest',inline:'nearest'});
  });
  let suppressClick=false;
  strip.addEventListener('click',e=>{
    if(suppressClick&&e.detail){e.stopImmediatePropagation();e.preventDefault();}
    suppressClick=false;
  },true);
  strip.addEventListener('pointerdown',down=>{
    if(!down.isPrimary||down.button!==0||!(down.target instanceof Element))return;
    const button=down.target.closest<HTMLButtonElement>('button[data-tool]');
    if(!button)return;
    suppressClick=false;
    const controller=new AbortController(),{signal}=controller;
    const initial=Array.from(strip.children);
    let moving=false;
    function finish(commit:boolean) {
      controller.abort();
      if(!moving)return;
      strip.classList.remove('ordering');
      button!.classList.remove('reordering');
      if(commit)persistFavorites();else strip.replaceChildren(...initial);
      setTimeout(()=>{suppressClick=false;},0);
    }
    window.addEventListener('pointermove',ev=>{
      if(ev.pointerId!==down.pointerId)return;
      if(!moving&&Math.hypot(ev.clientX-down.clientX,ev.clientY-down.clientY)<5)return;
      moving=suppressClick=true;
      strip.classList.add('ordering');button.classList.add('reordering');
      const box=strip.getBoundingClientRect();
      strip.scrollLeft+=ev.clientX<box.left+8?-12:ev.clientX>box.right-8?12:0;
      const before=Array.from(strip.children).find(el=>{
        if(el===button)return false;
        const r=el.getBoundingClientRect();
        return ev.clientX<r.left+r.width/2;
      });
      if((before??null)!==button.nextElementSibling)strip.insertBefore(button,before??null);
      if(!strip.hasPointerCapture(ev.pointerId))strip.setPointerCapture(ev.pointerId);
    },{signal});
    window.addEventListener('pointerup',e=>{if(e.pointerId===down.pointerId)finish(true);},{signal});
    window.addEventListener('pointercancel',()=>finish(false),{signal});
    window.addEventListener('blur',()=>finish(false),{signal});
    window.addEventListener('keydown',e=>{if(e.key==='Escape'&&moving){e.preventDefault();finish(false);}},{capture:true,signal});
  });

  function renderTools(): void {
    const pinned = get('favorites');
    pinned.replaceChildren();
    for (const id of favorites) {
      const tool = tools.get(id)!;
      const button=toolButton(id,tool.label,false);
      button.title+=uiText(' · Перетащите для сортировки');
      pinned.append(button);
    }
    renderToolList();
  }

  function renderToolList(): void {
    const list = get('tools-list');
    list.replaceChildren();
    const filter = toolSearch.value.trim().toLocaleLowerCase('ru');
    const sections = new Map<string,{tool:typeof DRAWING_TOOLS[number];english:string}[]>();
    for (const tool of DRAWING_TOOLS) {
      if (openGroup && tool.group !== openGroup) continue;
      const english = isAddedDrawing(tool.id) ? addedDrawings[tool.id][2] : '';
      if (filter && ![tool.label,english].some(label=>label.toLocaleLowerCase().includes(filter))) continue;
      const section = (openGroup ? toolSection(tool.id) : drawingGroups[tool.group]) ?? '';
      const rows = sections.get(section) ?? [];
      rows.push({tool,english});
      sections.set(section,rows);
    }
    for (const [section,rows] of sections) {
      if (section) {
        const heading = document.createElement('div');
        heading.className = 'tool-menu-group';
        heading.textContent = translate(section);
        list.append(heading);
      }
      for (const {tool} of rows) {
      const { id, label } = tool;
      const row = document.createElement('div');
      row.className = 'tool-menu-row';
      const star = document.createElement('button');
      star.type = 'button';
      star.dataset.favorite = id;
      const favorited = favorites.has(id);
      star.textContent = favorited ? '★' : '☆';
      star.title = favorited ? uiPhrase`Убрать «${label}» из избранного` : uiPhrase`Добавить «${label}» в избранное`;
      star.setAttribute('aria-label', star.title);
      star.setAttribute('aria-pressed', String(favorited));
      star.addEventListener('click', () => {
        if (favorites.has(id)) favorites.delete(id);
        else favorites.add(id);
        preferences.setItem('drawing-favorites', JSON.stringify([...favorites]));
        renderTools();
        strip.dispatchEvent(new CustomEvent("favorites-changed", { detail: favorites.has(id) }));
        list.querySelector<HTMLButtonElement>(`[data-favorite="${id}"]`)?.focus();
      });
      row.append(toolButton(id, label, true), star);
      list.append(row);
      }
    }
  }

  function updateButton(button: HTMLButtonElement, label: string, pressed: boolean, glyph?: string): void {
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(pressed));
    if (glyph !== undefined) button.textContent = glyph;
  }

  function actionButton(action: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.addEventListener('click', action);
    return button;
  }

  const objectList = get('object-tree');
  const rows = new Map<string, ReturnType<typeof createRow>>();
  let objects: readonly Drawing[] = [];
  function removeSelection() {
    run(drawings.removeMany([...drawings.selectedIds]));
  }
  function toggleObjects(ids: readonly string[], property: 'hidden' | 'locked') {
    run(drawings.toggleMany(ids, property));
  }
  function hideSelection() { toggleObjects([...drawings.selectedIds],'hidden'); }
  const tree = mountObjectTree(objectList, instrument, () => drawings.selectedIds,
    { select:ids => drawings.selectIds(ids), toggle:toggleObjects, remove:(ids,replayGroup) => run(drawings.removeMany(ids,replayGroup)),
      refresh:ids => drawings.refreshGroupState(ids),
      recordMove:replay => run(drawings.recordTreeMove(replay)),
      rename:(id,name) => run(drawings.update({name},id)), edit:editObject, copy:ids => drawings.copy(ids) });
  const isTap = (press: PositionPress, point: { clientX: number; clientY: number }) =>
    Math.abs(point.clientX - press.x) + Math.abs(point.clientY - press.y) < 5;
  function placePosition(press: PositionPress, point: { pageX: number; pageY: number }): void {
    drawings.placePositionTap(press.id,point.pageX,point.pageY);
    drawings.placeStepTap(press.id,point.pageX,point.pageY);
  }
  if (webTools) {
    installDrawingTouch(chart, drawings, () => !ruler.active &&
      (activeTool === 'pointer' || !!drawings.draftHistory));
  }
  function previewAt(id:string,pageX:number,pageY:number) {
    if(!pricePlotOffset(chart,{pageX,pageY})) return;
    aimed={id,pageX,pageY};
    previewFrame??=requestAnimationFrame(()=>{
      previewFrame=undefined;
      if(aimed?.id===drawings.touchPlacementId && aimed) drawings.previewTouchPoint(aimed.pageX,aimed.pageY);
    });
  }
  document.addEventListener('touchstart', event => {
    positionTouch = undefined;
    if (event.touches.length !== 1 || !chartHost.contains(event.target as Node)) {
      if(event.touches.length>1) clearAim();
      return;
    }
    const finger = event.changedTouches[0];
    if (!finger || !pricePlotOffset(chart, finger)) return;
    const id = drawings.beginPositionTouch() ?? drawings.beginStepTouch();
    if (id) {
      positionTouch = { id, finger: finger.identifier, x: finger.clientX, y: finger.clientY };
      if(webTools) {
        if(!aimed) previewAt(id,finger.pageX,finger.pageY);
        event.preventDefault();
        event.stopPropagation();
      }
    }
  }, { capture: true, passive: false });
  chartHost.addEventListener('touchstart', event => {
    if (event.touches.length > 1) {
      positionTouch = undefined;
      plotPress = undefined;
      drawings.cancelFreehandStroke();
    }
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', event => {
    if (!positionTouch) return;
    const finger = event.touches[0];
    if(webTools && event.touches.length===1 && finger?.identifier===positionTouch.finger) {
      if(positionTouch.moving || !isTap(positionTouch,finger)){
        positionTouch.moving=true;
        previewAt(positionTouch.id,finger.pageX,finger.pageY);
      }
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.touches.length !== 1 || !finger || finger.identifier !== positionTouch.finger || !isTap(positionTouch, finger)) {
      positionTouch = undefined;
    }
  }, { capture: true, passive: false });
  document.addEventListener('touchcancel', event => {
    clearAim();
    positionTouch = undefined;
    if (chartHost.contains(event.target as Node)) drawings.cancelFreehandStroke();
  }, true);
  document.addEventListener('touchend', event => {
    const press = positionTouch;
    positionTouch = undefined;
    if (!press || event.touches.length) return;
    if (webTools && press.moving) {
      event.preventDefault();
      placement.textContent=document.documentElement.lang==='ru'?'Коснитесь графика, чтобы закрепить точку':'Tap the chart to confirm the point';
      return;
    }
    const finger = Array.from(event.changedTouches).find(touch => touch.identifier === press.finger);
    if (!finger || !isTap(press, finger) || drawings.touchPlacementId !== press.id || !pricePlotOffset(chart, finger)) return;
    event.preventDefault();
    const point=aimed?.id===press.id ? aimed : finger;
    clearAim();
    placePosition(press, point);
    if(webTools && drawings.touchPlacementId===press.id){
      placement.textContent=document.documentElement.lang==='ru'?'Ведите пальцем или коснитесь следующей точки':'Drag to preview or tap the next point';
    }
  }, { passive: false });
  chartHost.addEventListener('pointerdown', event => {
    const id = drawings.touchPlacementId;
    positionMouse = id && event.pointerType === 'mouse' && event.isPrimary && event.button === 0 && pricePlotOffset(chart,event)
      ? { id, x: event.clientX, y: event.clientY } : undefined;
    if (event.isPrimary && event.button === 0 && activeTool === 'pointer'
        && chart.getDom(pricePane, 'main')?.contains(event.target as Node)) {
      if (event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !ruler.active && !document.querySelector('dialog[open]')) {
        startRuler();
      } else if (ruler.present && !ruler.active) ruler.clear();
    }
    drawings.additiveSelection = activeTool === 'pointer' && (event.ctrlKey || event.metaKey);
    plotPress = undefined;
    if (!event.isPrimary || activeTool !== 'pointer' || ruler.active || !drawings.selectedIds.size || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const panes = new Set(['candle_pane', ...chart.getIndicators().map(indicator => indicator.paneId)]);
    if ([...panes].some(pane => chart.getDom(pane,'main')?.contains(event.target as Node))) {
      plotPress = {x:event.clientX,y:event.clientY,touch:event.pointerType === 'touch',started:event.timeStamp};
    }
  }, true);
  chartHost.addEventListener('pointermove', event => {
    if (positionMouse && !isTap(positionMouse,event)) positionMouse = undefined;
    if (plotPress && event.isPrimary && Math.hypot(event.clientX-plotPress.x,event.clientY-plotPress.y) >= 5) plotPress = undefined;
  });
  chartHost.addEventListener('pointercancel', () => { plotPress = positionMouse = undefined; });
  chartHost.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'touch') plotPress = undefined;
    drawings.clearHover();
  });
  function finishPlotPress(x: number, y: number) {
    const press = plotPress;
    plotPress = undefined;
    // A tree selection lives in Analogue. KLineCharts only deselects overlays it selected itself.
    if (press && activeTool === 'pointer' && drawings.selectedIds.size && Math.hypot(x-press.x,y-press.y) < 5) {
      drawings.deselect();
    }
  }
  chartHost.addEventListener('click', event => {
    const press = positionMouse;
    positionMouse = undefined;
    if (press && isTap(press,event)) placePosition(press,event);
    if (event.detail > 0) finishPlotPress(event.clientX,event.clientY);
  });
  document.addEventListener('touchend', event => {
    if (!plotPress?.touch) return;
    const finger = event.changedTouches[0];
    // The chart handles touchend on <html> and suppresses the synthetic mouse click.
    if (finger && event.touches.length === 0 && event.timeStamp-plotPress.started < 500) finishPlotPress(finger.clientX,finger.clientY);
    else plotPress = undefined;
  });
  document.addEventListener('keyup', event => {
    if (event.key === 'Control' || event.key === 'Meta') drawings.additiveSelection = false;
  });
  window.addEventListener('blur', () => {
    drawings.additiveSelection = false;
    plotPress = undefined;
    positionTouch = positionMouse = undefined;
    drawings.finishMarkerStroke();
  });
  chartHost.addEventListener('mousedown', down => {
    if (activeTool !== 'pointer' || ruler.active || down.button !== 0 || !(down.ctrlKey || down.metaKey)) return;
    const plot = chart.getDom('candle_pane', 'main');
    if (!plot || !plot.contains(down.target as Node)) return;
    if (plot.dataset.drawingCursor && plot.dataset.drawingCursor !== 'default') return;
    const bounds = plot.getBoundingClientRect();
    const host = chartHost.getBoundingClientRect();
    const ox = down.clientX - bounds.left, oy = down.clientY - bounds.top;
    const original = [...drawings.selectedIds];
    const origin = instrument();
    let box: HTMLDivElement | undefined;
    let left = ox, right = ox, top = oy, bottom = oy;
    function move(e: MouseEvent) {
      if (!box && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (!box) {
        box = document.createElement('div'); box.className = 'drawing-marquee'; chartHost.append(box);
      }
      const x = Math.max(0, Math.min(bounds.width, e.clientX - bounds.left));
      const y = Math.max(0, Math.min(bounds.height, e.clientY - bounds.top));
      left = Math.min(ox,x); right = Math.max(ox,x); top = Math.min(oy,y); bottom = Math.max(oy,y);
      Object.assign(box.style, { left: bounds.left-host.left+left+'px', top: bounds.top-host.top+top+'px', width: right-left+'px', height: bottom-top+'px' });
    }
    function cleanup() {
      window.removeEventListener('mousemove',move,true); window.removeEventListener('mouseup',finish,true);
      window.removeEventListener('blur',cleanup); box?.remove();
    }
    function finish() {
      cleanup();
      if (!box || origin !== instrument()) return;
      const ids = objects.filter(item => {
        if (!drawings.isVisible(item)) return false;
        const points = drawings.drawingPixels(item);
        if (!Array.isArray(points) || !points.length) return false;
        const style = {...DEFAULT_DRAWING_STYLE, ...item.style};
        const coordinates = points.map(({x,y}) => ({x:x ?? NaN,y:y ?? NaN}));
        const position = isPositionKind(item.kind) ? { settings: item.position ?? DEFAULT_POSITION_SETTINGS,
          spec:positionSpec(origin), anchors:item.anchors, style } : undefined;
        const series = isAddedDrawing(item.kind) && drawingUsesSeries(item.kind) ? drawingSeries(chart) : undefined;
        const figures = drawingFigures(item.kind, coordinates, bounds, item.text, position, style, false, false, item.anchors, series);
        return intersectsDrawing(figures,{left,right,top,bottom});
      }).map(item => item.id);
      setTimeout(() => { if (origin === instrument()) drawings.selectIds([...original, ...ids]); },0);
    }
    window.addEventListener('mousemove',move,true); window.addEventListener('mouseup',finish,true);
    window.addEventListener('blur',cleanup);
  }, true);
  function createRow(item: Drawing) {
    const { id, kind } = item;
    const row = document.createElement('div');
    row.className = 'object-row';
    row.dataset.objectId = id;
    const label = document.createElement('button');
    label.type = 'button';
    label.onclick = event => drawings.select(id, event.ctrlKey || event.metaKey);
    label.className = 'object-select';
    label.setAttribute('aria-haspopup','menu');
    label.addEventListener('dblclick', () => { if (selected?.id === id) editObject(selected); });
    const icon = document.createElement('span');
    icon.className = 'object-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = toolIcon(kind);
    const title = document.createElement('span');
    label.append(icon, title);
    const visibility = actionButton(() => toggleObjects(drawings.actionIds(id), 'hidden'));
    const locking = actionButton(() => toggleObjects(drawings.actionIds(id), 'locked'));
    const remove = actionButton(() => run(drawings.removeMany(drawings.actionIds(id))));
    visibility.className = 'object-row-action object-visibility';
    locking.className = 'object-row-action object-lock';
    remove.className = 'object-row-action object-remove';
    remove.innerHTML = actionIcon('trash');
    row.append(label, locking, visibility, remove);
    return { row, label, title, visibility, locking, remove };
  }

  function renderObjects(items: readonly Drawing[], current?: Drawing): void {
    objects = items;
    if (selected?.id !== current?.id) {
      closeTemplates();
      get('object-more-menu').hidePopover();
    }
    selected = current;
    copyLink.hidden = current?.kind!=='chartPublication' || !current.attachment;
    updateZoneText(current && drawings.selectedIds.size===1 && drawings.isVisible(current) && !tree.flags(current.id)?.locked ? current : undefined);
    const ids = new Set(items.map(item => item.id));
    const selection = drawings.actionIds();
    const { allHidden, allLocked, canLock } = drawings.actionState(selection);
    const multiple = selection.length > 1;
    const scope = multiple ? uiText('выделенные объекты') : uiText('объект');
    const lockLabel = canLock ? (allLocked ? uiText('Разблокировать ') : uiText('Заблокировать ')) + scope : uiText('Рисунок заблокирован группой');
    for (const id of rows.keys()) if (!ids.has(id)) rows.delete(id);
    get('object-count').textContent = String(items.length);
    for (const item of items) {
      let entry = rows.get(item.id);
      if (!entry) {
        entry = createRow(item);
        rows.set(item.id, entry);
      }
      const isSelected = drawings.selectedIds.has(item.id);
      const group = tree.flags(item.id);
      const hidden = Boolean(item.hidden || group?.hidden);
      const locked = drawings.isLocked(item);
      entry.row.dataset.selected = String(isSelected);
      entry.row.dataset.hidden = String(hidden);
      entry.row.dataset.locked = String(locked);
      entry.title.textContent = drawingName(item);
      updateButton(entry.label, drawingName(item), isSelected);
      const bulk = multiple && isSelected;
      const eyeLabel = bulk ? (allHidden ? uiText('Показать ') : uiText('Скрыть ')) + scope : hidden ? uiText('Показать объект') : uiText('Скрыть объект');
      updateButton(entry.visibility, eyeLabel, hidden);
      updateButton(entry.locking, bulk ? lockLabel : group?.locked ? uiText('Рисунок заблокирован группой') : locked ? uiText('Разблокировать объект') : uiText('Заблокировать объект'), locked);
      entry.locking.disabled = bulk ? !canLock : Boolean(group?.locked);
      entry.remove.title = bulk ? uiText('Удалить выделенные объекты') : uiText('Удалить объект');
      entry.remove.setAttribute('aria-label',entry.remove.title);
      const eye = hidden ? 'eyeOff' : 'eye';
      const padlock = locked ? 'lock' : 'unlock';
      if (entry.visibility.dataset.icon !== eye) { entry.visibility.dataset.icon = eye; entry.visibility.innerHTML = actionIcon(eye); }
      if (entry.locking.dataset.icon !== padlock) { entry.locking.dataset.icon = padlock; entry.locking.innerHTML = actionIcon(padlock); }
    }
    tree.render(items, rows);
    get('object-empty').hidden = items.length > 0;
    toolbar.hidden = !current;
    if (!current) return;
    const text = current.kind === 'note';
    const style = { ...DEFAULT_DRAWING_STYLE, ...(text ? noteStyle : {}), ...current.style };
    get('selected-object-name').textContent = drawingName(current);
    const level = current.kind === 'level';
    toolbar.dataset.kind = current.kind;
    const ink = textColor.parentElement!;
    if ((level || text) && ink.parentElement !== toolbar) noteSize.before(ink);
    else if (!level && !text && ink.parentElement === toolbar) get('object-more-menu').prepend(ink);
    if (level && dash.parentElement !== toolbar) get('edit-object').before(dash);
    else if (!level && dash.parentElement === toolbar) get('object-more-menu').prepend(dash);
    stroke.parentElement!.hidden = text;
    width.hidden = text;
    noteSize.hidden = !text;
    noteSize.value = String(style.fontSize ?? 12);
    crossing.hidden=!supportsAlert(current.kind);
    crossing.title=uiText('Добавить оповещение для «')+drawingName(current)+'» · Alt+A';
    crossing.removeAttribute('aria-pressed');
    crossing.setAttribute('aria-label', crossing.title);
    get('object-fill-control').hidden = !tools.get(current.kind)?.filled || isPositionKind(current.kind);
    setSwatch(stroke,style.stroke);
    setSwatch(fill,style.fill,style.fillOpacity);
    setSwatch(textColor,style.textColor);
    riskInk.parentElement!.hidden = rewardInk.parentElement!.hidden = !isPositionKind(current.kind);
    setSwatch(riskInk,style.riskColor ?? DEFAULT_POSITION_STYLE.riskColor,style.fillOpacity);
    setSwatch(rewardInk,style.rewardColor ?? DEFAULT_POSITION_STYLE.rewardColor,style.fillOpacity);
    width.value = String(style.width);
    dash.value = style.dash;
    lock.disabled = !canLock;
    updateButton(lock, lockLabel, allLocked);
    updateButton(hide, (allHidden ? uiText('Показать ') : uiText('Скрыть ')) + scope, allHidden, allHidden ? uiText('Показать') : uiText('Скрыть'));
    const trash = get('delete-drawing');
    trash.title = uiText('Удалить ') + scope + ' (Delete)';
    trash.setAttribute('aria-label', uiText('Удалить ') + scope);
  }

  get('edit-object').addEventListener('click', () => { if (selected) editObject(selected); });
  get('delete-drawing').addEventListener('click', removeSelection);
  crossing.addEventListener('click',()=>{if(selected)navigation.drawingAlert(selected);});
  lock.addEventListener('click', () => toggleObjects(drawings.actionIds(), 'locked'));
  hide.addEventListener('click', hideSelection);
  noteSize.addEventListener('change', () => {
    if (noteSize.validity.valid && Number.isInteger(noteSize.valueAsNumber)) run(drawings.update({ style:{ fontSize:noteSize.valueAsNumber } }));
  });
  for (const [input, patch] of [
    [stroke, () => ({ stroke: swatchColor(stroke) })],
    [fill, () => ({ fill: fill.value, fillOpacity: Number(fill.dataset.opacity ?? 100) })],
    [textColor, () => ({ textColor: swatchColor(textColor) })],
    [width, () => ({ width: Number(width.value) })],
    [dash, () => ({ dash: dash.value as NonNullable<Drawing['style']>['dash'] })]
  ] as const) {
    input.addEventListener('change', () => run(drawings.update({ style: patch() })));
  }
  menuButton.addEventListener('click', () => {
    drawingOptions.hidePopover();
    showTools(true);
    if (!touchWeb()) toolSearch.focus();
  });
  toolSearch.addEventListener('input',renderToolList);
  document.addEventListener('pointerdown', event => {
    const node = event.target as Node | null;
    if (node && !toolMenu.contains(node) && !menuButton.contains(node) && !toolGroups.contains(node)) showTools(false);
  });
  document.querySelector('[data-tool="pointer"]')!.addEventListener('click', () => drawings.deselect());
  document.addEventListener('keydown', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') {
      if (!toolMenu.hidden) {
        event.preventDefault();
        showTools(false);
        lastMenuTrigger.focus();
      } else if (ruler.present) {
        event.preventDefault();
        ruler.clear();
      } else if (selected || activeTool !== 'pointer') {
        event.preventDefault();
        if (!drawings.finishDrawing()) drawings.deselect();
      }
      return;
    }
    if (target?.closest('input, select, textarea, [contenteditable]')) return;
    if (event.ctrlKey && !event.altKey && !event.metaKey && (event.code === 'KeyZ' || event.code === 'KeyY') &&
        (target === document.body || target?.closest('.app-header, #chart-tabs, #chart-panel, #objects-panel, #watchlist-panel'))) {
      event.preventDefault();
      replayHistory(event.code === 'KeyY' || event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if(event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&event.code==='KeyA'&&selected&&
        supportsAlert(selected.kind)&&(target===document.body||target?.closest('#object-tree,#object-toolbar'))){
      event.preventDefault();if(!event.repeat)navigation.drawingAlert(selected);return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyA' &&
        (target === document.body || target?.closest('#chart,#object-tree,#object-toolbar,.tree-commands'))) {
      event.preventDefault();
      drawings.selectIds(objects.map(item => item.id));
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyC' && selected &&
        !window.getSelection()?.toString() && target?.closest('#chart, #object-tree, #object-toolbar')) {
      event.preventDefault();
      drawings.copy([...drawings.selectedIds]);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyD' && selected) {
      event.preventDefault();
      if (!event.repeat) run(drawings.duplicate());
      return;
    }
    if (event.metaKey) return;
    if (event.key === 'Control' && !event.altKey) setTemporarySnap(true);
    if (event.ctrlKey && event.altKey && !event.shiftKey && event.code === 'KeyH' && !event.getModifierState('AltGraph')) {
      event.preventDefault();
      if (!event.repeat) setDrawingsHidden(!drawings.areDrawingsHidden);
      return;
    }
    if (event.ctrlKey) return;
    if (event.altKey) {
      const tool = event.shiftKey ? event.code === 'KeyR' ? 'zone' : undefined
        : drawingShortcuts[event.code as keyof typeof drawingShortcuts];
      if (!tool || !canDraw()) return;
      event.preventDefault();
      if (!event.repeat) {
        showTools(false);
        beginDrawing(tool);
        if (activeTool === tool) chartHost.focus();
      }
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && activeTool !== 'pointer' && !isFreehand(activeTool) &&
        (target === chartHost || target?.closest<HTMLButtonElement>('button[data-tool]')?.dataset.tool === activeTool)) {
      event.preventDefault();
      if (!event.repeat) openExactPlacement();
      return;
    }
    if (event.key === 'Delete' && selected) {
      event.preventDefault();
      removeSelection();
      return;
    }
    const direction = arrowDirections[event.key as keyof typeof arrowDirections];
    const otherControl = target?.closest('button, [role="separator"]') && !target.closest('#object-tree, #object-toolbar');
    if (direction && selected && drawings.isVisible(selected) && !drawings.isLocked(selected) && !otherControl) {
      event.preventDefault();
      run(drawings.nudge(direction[0], direction[1]));
    }
  });
  renderTools();
  return { drawings, setTreeIndicators: tree.setIndicators };
}
