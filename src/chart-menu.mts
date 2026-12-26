import { localizedMarkup as uiMarkup, translate as uiText, phrase as uiPhrase, appLocale } from './i18n.ts';
import { preferences } from './preferences.ts';
import { supportsAlert } from './drawing-alert.ts';
import type { Chart } from 'klinecharts';
import { normalizeAppearance, type ChartAppearance } from './appearance.mts';
import { isChartType, type ChartType } from './chart-controls.mts';
import { normalizeIndicators, type Indicator } from './indicators.mts';
import { isContextKey, mountContextMenu, mountNameDialog, type MenuAction } from './context-menu.mts';
import type { ChartDrawings } from './drawings.mts';
import { compatiblePreset, drawingDefaultTemplate, drawingTemplates, removeDrawingTemplate, saveDrawingTemplate, type Preset } from './drawing-templates.mts';
import { DRAWING_TOOLS } from './drawing-tools.ts';
import { DEFAULT_DRAWING_STYLE, DURATIONS, SUPPORTED_INTERVALS, type Anchor, type Drawing, type Interval } from './model.ts';
import { DEFAULT_POSITION_STYLE, isPositionKind } from './position.ts';
import type { mountPaperOrders } from './paper-orders.mts';

export type ChartPreset = { type: ChartType; appearance: ChartAppearance; indicators: Indicator[] };
type Options = {
  copyPrice(value: string): Promise<void>;
  createAlert: (price:number)=>void;
  drawingAlert:(d:Drawing)=>void;
  chart: Chart;
  host: HTMLElement;
  drawings: ChartDrawings;
  isReady: () => boolean;
  reset: () => void;
  openObjects: () => void;
  openSettings: () => void;
  interval: () => Interval;
  readPreset: () => ChartPreset;
  applyPreset: (snapshot: ChartPreset) => void;
  removeIndicators: () => void;
  formatPrice: (price: number) => string;
  formatTime: (timestamp: number) => string;
  report: (error: unknown) => void;
  paper: ReturnType<typeof mountPaperOrders>;
};

const paneId = 'candle_pane';
const presetKey = 'chart-presets-v1';
const priceNumber = new Intl.NumberFormat(appLocale, { useGrouping: false, maximumFractionDigits: 8 });
const volumeNumber = new Intl.NumberFormat(appLocale, { maximumFractionDigits: 4 });

function readPresets(): Map<string, ChartPreset> {
  const presets = new Map<string, ChartPreset>();
  try {
    const raw: unknown = JSON.parse(preferences.getItem(presetKey) ?? '[]');
    if (!Array.isArray(raw)) return presets;
    for (const entry of raw.slice(0,30)) {
      if (!entry || typeof entry.name !== 'string' || !entry.name.trim() || !isChartType(entry.type)) continue;
      presets.set(entry.name,{type:entry.type,appearance:normalizeAppearance(entry.appearance),indicators:normalizeIndicators(entry.indicators)});
    }
  } catch { /* Use the default menu if stored templates cannot be read. */ }
  return presets;
}


function mountDataTable(options: Options) {
  const dialog = document.createElement('dialog');
  dialog.id = 'chart-data-dialog';
  dialog.className = 'chart-data-dialog';
  dialog.setAttribute('aria-labelledby','chart-data-title');
  dialog.innerHTML = uiMarkup('<header><h2 id="chart-data-title">Данные свечей</h2><button type="button" aria-label="Закрыть таблицу">×</button></header><div class="chart-data-table" tabindex="0" aria-label="Таблица данных"><table><thead><tr><th scope="col">Время</th><th scope="col">Откр.</th><th scope="col">Макс.</th><th scope="col">Мин.</th><th scope="col">Закр.</th><th scope="col">Объём</th></tr></thead><tbody></tbody></table></div>');
  document.body.append(dialog);
  dialog.querySelector('button')!.onclick = () => dialog.close();
  return (timestamp?: number) => {
    const data = options.chart.getDataList();
    const range = options.chart.getVisibleRange();
    const index = timestamp === undefined ? -1 : data.findIndex(item => item.timestamp === timestamp);
    const end = Math.min(data.length,range.to);
    const start = Math.max(0,range.from,Math.min(end-200,index < 0 ? end : index-30));
    const body = dialog.querySelector('tbody')!;
    body.replaceChildren();
    for (const candle of data.slice(start,Math.min(end,start+200)).reverse()) {
      const row = body.insertRow();
      if (candle.timestamp === timestamp) row.dataset.current = 'true';
      const prices = [candle.open,candle.high,candle.low,candle.close].map(options.formatPrice);
      for (const value of [options.formatTime(candle.timestamp),...prices,candle.volume === undefined ? '—' : volumeNumber.format(candle.volume)]) {
        row.insertCell().textContent = value;
      }
    }
    dialog.showModal();
    body.querySelector('[data-current]')?.scrollIntoView({block:'nearest'});
  };
}

export function mountChartMenu(options: Options) {
  const { chart, host, drawings } = options;
  const menu = mountContextMenu('chart-context-menu',uiText('Действия с графиком'));
  const drawingMenu = mountContextMenu('drawing-context-menu',uiText('Действия с рисунком'));
  const showTable = mountDataTable(options);
  const nameDialog = mountNameDialog('chart-preset-name');
  const drawingTemplateName = mountNameDialog('drawing-template-name');
  const deleteDialog = document.createElement('dialog');
  deleteDialog.id = 'chart-delete-drawings';
  deleteDialog.className = 'context-name-dialog';
  deleteDialog.setAttribute('aria-labelledby', 'chart-delete-drawings-title');
  deleteDialog.innerHTML = uiMarkup('<form method="dialog"><h2 id="chart-delete-drawings-title"></h2><p>Все рисунки этого инструмента можно восстановить одним действием «Отменить».</p><footer><button value="cancel" autofocus>Отмена</button><button class="dialog-save" value="delete">Удалить</button></footer></form>');
  document.body.append(deleteDialog);
  let deletionTicker: string | undefined;
  deleteDialog.addEventListener('close', () => {
    host.focus({ preventScroll: true });
    if (deleteDialog.returnValue === 'delete' && deletionTicker === chart.getSymbol()?.ticker && options.isReady()) {
      run(drawings.removeAll());
    }
  });
  let pointer: {x: number; y: number} | undefined;
  let contextHit: {drawing: Drawing; x: number; y: number} | undefined;
  host.addEventListener('pointerdown', () => { contextHit = undefined; }, true);
  drawings.onContextHit = (drawing,x,y) => { contextHit = {drawing,x,y}; };
  host.addEventListener('pointermove',event => { pointer = {x:event.clientX,y:event.clientY}; });
  const run = (promise: Promise<unknown>) => void promise.catch(options.report);
  const removeTemplate = (remove: () => boolean) => {
    try { return remove(); }
    catch (error) { options.report(error); return false; }
  };

  function point(x: number, y: number, useLast = false): Anchor | undefined {
    if (!options.isReady()) return;
    const plot = chart.getDom(paneId,'main')?.getBoundingClientRect();
    if (plot && x >= plot.left && x < host.getBoundingClientRect().right && y >= plot.top && y < plot.bottom) {
      const pixels = chart.convertFromPixel([{x:Math.min(plot.width-1,x-plot.left),y:y-plot.top}],{paneId});
      const value = Array.isArray(pixels) ? pixels[0] : pixels;
      if (Number.isFinite(value?.timestamp) && Number.isFinite(value?.value)) {
        const precision = chart.getSymbol()?.pricePrecision ?? 2;
        return {timestamp:value.timestamp!,value:Number(value.value!.toFixed(precision))};
      }
    }
    const bar = useLast ? chart.getDataList().at(-1) : undefined;
    return bar && {timestamp:bar.timestamp,value:bar.close};
  }

  function open(x: number, y: number, useLast = false) {
    drawingMenu.close();
    const ready = options.isReady();
    const anchor = point(x,y,useLast);
    const price = anchor && options.formatPrice(anchor.value);
    const indicatorCount = chart.getIndicators().length;
    const deleteDrawings = drawings.count;
    const items: MenuAction[] = [{label:uiText('Сбросить вид графика'),icon:'reset',hint:'Alt+R',disabled:!ready,run:options.reset}];
    if (anchor) items.push(
      {label:uiPhrase`Копировать цену ${price}`,icon:'copy',separator:true,run:() => run(options.copyPrice(priceNumber.format(anchor.value)))},
      {label:uiText('Вставить рисунок'),icon:'paste',hint:'Ctrl+V',disabled:!drawings.canPaste,run:() => run(drawings.paste(anchor))},
      {label:uiPhrase`Добавить оповещение на ${price}`,icon:'alert',hint:'Alt+A',separator:true,run:() => options.createAlert(anchor.value)},
      {label:uiText('Поставить вертикальную отметку'),icon:'vertical',run:() => run(drawings.addChartMarker('verticalLine',anchor))});
    const last = chart.getDataList().at(-1);
    if (anchor && last) items.push(...options.paper.choices(anchor.value,last.close).map(choice => ({...choice,label:uiPhrase`Бумажная · ${choice.label}`,icon:'chart' as const})));
    items.push({label:uiText('Бумажные заявки'),icon:'chart',run:options.paper.open});
    items.push({label:uiText('Открыть таблицу свечей'),icon:'table',separator:true,disabled:!ready,run:() => showTable(anchor?.timestamp)},
      {label:uiText('Дерево объектов'),icon:'folder',run:options.openObjects},
      {label:uiText('Стиль и индикаторы'),icon:'chart',children:chartTemplateActions});
    if (ready && deleteDrawings) items.push({label:uiPhrase`Удалить рисунки (${deleteDrawings})`,icon:'trash',separator:true,run:() => {
      deleteDialog.querySelector('h2')!.textContent = uiPhrase`Удалить рисунки (${drawings.count})?`;
      deletionTicker = chart.getSymbol()?.ticker;
      deleteDialog.returnValue = 'cancel';
      deleteDialog.showModal();
    }});
    if (indicatorCount) items.push({label:uiPhrase`Удалить индикаторы (${indicatorCount})`,icon:'trash',separator:!(ready && deleteDrawings),run:options.removeIndicators});
    items.push({label:uiText('Настройки графика…'),icon:'settings',separator:true,run:options.openSettings});
    menu.open(host,x,y,items);
  }

  function openDrawing(drawing: Drawing, x: number, y: number) {
    menu.close();
    const { id, kind } = drawing;
    if (!drawings.selectedIds.has(id)) drawings.select(id);
    const ids = drawings.actionIds(id);
    const {allLocked,canLock,allHidden} = drawings.actionState(ids);
    const scope = ids.length > 1 ? uiText(' выделенные объекты') : '';
    const locked = drawings.isLocked(drawing);
    const name = DRAWING_TOOLS.find(tool => tool.id === kind)!.label;
    const update = (patch: Parameters<ChartDrawings['update']>[0]) => run(drawings.update(patch,id));
    const items: MenuAction[] = [];
    if(supportsAlert(kind)) items.push({
      label:uiText('Добавить оповещение для «')+name+'»…',icon:'alert',hint:'Alt+A',run:()=>options.drawingAlert(drawing)
    });
    if(drawing.crossingAlert)items.push({label:uiText('Отключить старое оповещение на графике'),icon:'alert',
      run:()=>update({crossingAlert:false})});
    const preset: Preset = {
      style:{...DEFAULT_DRAWING_STYLE,...(isPositionKind(kind) ? DEFAULT_POSITION_STYLE : {}),...drawing.style},
      position:drawing.position, text:kind === 'note' ? undefined : drawing.text
    };
    const current = DURATIONS[options.interval()];
    const visibility = (intervals?: Interval[]) => update({style:{intervals}});
    items.push({label:uiText('Шаблон'),icon:'chart',children:() => [
      {label:uiText('Сохранить шаблон как…'),run:() => drawingTemplateName(uiPhrase`Сохранить шаблон · ${name}`,'',label => {
        try {
          if (!saveDrawingTemplate(kind,label,preset)) options.report(new Error(uiText('Шаблон с таким названием уже существует.')));
        } catch (error) { options.report(error); }
      })},
      {label:uiText('Применить шаблон по умолчанию'),run:() => update(drawingDefaultTemplate(kind))},
      ...drawingTemplates(kind).map(template => ({label:template.name,
        run:() => update(compatiblePreset(kind,kind,template.values,preset)),
        remove:{label:uiPhrase`Удалить шаблон ${template.name}`,run:() => removeTemplate(() => removeDrawingTemplate(kind,template.name))}}))
    ]},{label:uiText('Порядок слоёв'),icon:'layers',children:[
      {label:uiText('Перенести поверх'),run:() => run(drawings.reorder(id,'front'))},
      {label:uiText('Отправить назад'),run:() => run(drawings.reorder(id,'back'))},
      {label:uiText('На один слой вперёд'),run:() => run(drawings.reorder(id,'forward'))},
      {label:uiText('На один слой назад'),run:() => run(drawings.reorder(id,'backward'))}
    ]},{label:uiText('Видимость на интервалах'),icon:'eye',children:[
      {label:uiText('Текущий и выше'),run:() => visibility(SUPPORTED_INTERVALS.filter(k=>DURATIONS[k]>=current))},
      {label:uiText('Текущий и ниже'),run:() => visibility(SUPPORTED_INTERVALS.filter(k=>DURATIONS[k]<=current))},
      {label:uiText('Только текущий'),run:() => visibility([options.interval()])},
      {label:uiText('Все интервалы'),run:() => visibility()}
    ]},{label:uiText('Дерево объектов'), icon:'folder',run:options.openObjects});
    if (isPositionKind(kind)) items.push({label:uiText('Создать бумажную лимитную заявку…'),icon:'chart',separator:true,
      run:() => options.paper.openTicket({side:kind === 'longPosition' ? 'buy' : 'sell',kind:'limit'},drawing.anchors[0].value)});
    items.push({label:uiText('Клонировать'),icon:'copy',separator:true,hint:'Ctrl+D',run:() => run(drawings.duplicate(id))},
      {label:uiText('Копировать'),icon:'copy',hint:'Ctrl+C',run:() => drawings.copy([id])});
    if (isPositionKind(kind)) items.push({label:uiText('Переворот'),icon:'flip',separator:true,disabled:locked,run:() => run(drawings.flipPosition(id))});
    items.push({label:(allLocked ? uiText('Разблокировать') : uiText('Заблокировать'))+scope,icon:allLocked ? 'unlock' : 'lock',
      disabled:!canLock,run:() => run(drawings.toggleMany(ids,'locked'))},
    {label:(allHidden ? uiText('Показать') : uiText('Скрыть'))+scope,icon:allHidden ? 'eye' : 'eyeOff',run:() => run(drawings.toggleMany(ids,'hidden'))},
    {label:uiText('Удалить')+scope,icon:'trash',hint:'Del',run:() => run(drawings.removeMany(ids))},
    {label:uiText('Настройки…'),icon:'settings',separator:true,run:() => drawings.openSettings(drawing)});
    drawingMenu.open(host,x,y,items);
  }

  function chartTemplateActions(): MenuAction[] {
    const persist = (presets: Map<string, ChartPreset>) => preferences.setItem(presetKey,JSON.stringify([...presets].map(([name,value]) => ({name,...value}))));
    const save: MenuAction = {label:uiText('Сохранить стиль и индикаторы…'),icon:'chart',run:() => nameDialog(uiText('Сохранить стиль и индикаторы'),'',name => {
      try {
        const presets = readPresets();
        if (presets.has(name)) throw new Error(uiText('Шаблон с таким названием уже существует.'));
        if (presets.size >= 30) throw new Error(uiText('Достигнут предел в 30 шаблонов.'));
        presets.set(name,options.readPreset());
        persist(presets);
      } catch (error) { options.report(error); }
    })};
    const presets = readPresets();
    return [save,...[...presets].map(([name,snapshot]): MenuAction => ({label:name,icon:'chart',run:() => options.applyPreset(snapshot),
      remove:{label:uiPhrase`Удалить шаблон ${name}`,run:() => removeTemplate(() => {
        const current = readPresets();
        if (!current.delete(name)) return false;
        persist(current);
        return true;
      })}}))];
  }

  host.addEventListener('contextmenu', event => {
    event.preventDefault();
    const hit = contextHit;
    contextHit = undefined;
    if (host.classList.contains('drawing')) {
      drawings.finishDrawing();
      return;
    }
    const {clientX:x,clientY:y} = event;
    if (hit && Math.abs(hit.x-x) < 3 && Math.abs(hit.y-y) < 3) openDrawing(hit.drawing,x,y);
    else open(x,y);
  });
  host.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || host.classList.contains('drawing')) return;
    const bounds = host.getBoundingClientRect();
    const x = pointer?.x ?? bounds.left + bounds.width/2, y = pointer?.y ?? bounds.top + bounds.height/2;
    if (isContextKey(event)) {
      event.preventDefault();
      const selected = drawings.selection;
      if (selected && drawings.isVisible(selected)) openDrawing(selected,x,y);
      else open(x,y,true);
      return;
    }
    const paste = (event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyV';
    const alert = event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyA';
    if (!alert && !(paste && drawings.canPaste) || event.repeat || event.shiftKey) return;
    const selected=drawings.selection;
    if(alert&&selected&&drawings.isVisible(selected)&&supportsAlert(selected.kind)){
      event.preventDefault();options.drawingAlert(selected);return;
    }
    const anchor = point(x,y,true);
    if (!anchor) return;
    event.preventDefault();
    if (alert) options.createAlert(anchor.value);
    else run(drawings.paste(anchor));
  });
  return () => { menu.close(); drawingMenu.close(); };
}
