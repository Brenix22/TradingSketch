import { isScreenNote, isTextTool, screenPixel, screenPosition } from './screen-note.ts';
import { registerOverlay, utils, type Chart, type KLineData, type OverlayCreate, type OverlayEvent, type OverlayFigure } from 'klinecharts';
import { drawingAxisPrice, drawingFigures, positionBadgeColor, zoneGrips, zoneHandles, type PositionFigureOptions } from './drawing-tools.ts';
import { drawingHitTargets } from './drawing-hits.mts';
import { attachmentFigure } from './chart-attachments.mts';
import { isAttachmentDrawing,publicationUrl,validAttachment } from './drawing-attachment.ts';
import { appLocale } from './i18n.ts';
import { isAddedDrawing } from './drawing-catalog.ts';
import { drawingUsesSeries, type DrawingSeries } from './drawing-geometry.ts';

export function drawingSeries(chart: Chart): DrawingSeries {
  return {
    bars:chart.getDataList(),
    pixel: point => {
      const pixel = chart.convertToPixel(point,{paneId:'candle_pane'});
      return !Array.isArray(pixel) && Number.isFinite(pixel.x) && Number.isFinite(pixel.y)
        ? {x:pixel.x!,y:pixel.y!} : undefined;
    }
  };
}
import { freehandStyle, noteStyle, visibleOnInterval } from './drawing-settings.ts';
import { keepWicksVisible } from './zone-wicks.mts';
import { CHART_FONT } from './appearance.mts';
import {
  DEFAULT_DRAWING_STYLE, DRAWING_ANCHORS, DURATIONS, TOOLS, minimumDrawingAnchors, isFreehand, isMultiPointDrawing, type Anchor, type Drawing, type DrawingKind,
  type DrawingStyle, type Instrument, type Interval, type DrawingStoreApi, type PositionSettings
} from './model.ts';
import { DEFAULT_POSITION_SETTINGS, DEFAULT_POSITION_STYLE, isPositionKind, normalizePositionAnchors, positionMark, positionSpec,
  type PositionKind, type PositionMark } from './position.ts';
import { nextHistoryOrder, type HistoryDirection } from './chart-history.mts';
import { magnetPlacement, pricePane as paneId, pricePlotOffset, snapAnchorPrice, type DrawingSnap } from './drawing-magnet.mts';
import { markerIndexAtTime, markerPixels, markerTimeAtIndex } from './marker-coordinates.mts';

const selectionBlue = '#2962ff';
const timeLabels = new Map<string, Intl.DateTimeFormat>();
function formatTimeLabel(timestamp: number, chart: Chart): string {
  const zone = chart.getTimezone();
  const intraday = ['minute','hour'].includes(chart.getPeriod()?.type ?? '');
  const key = zone + '|' + intraday;
  let formatter = timeLabels.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(appLocale, { timeZone:zone, weekday:'short', day:'2-digit',
      month:'short', year:'2-digit', ...(intraday ? { hour:'2-digit', minute:'2-digit' } : {}) });
    timeLabels.set(key,formatter);
  }
  return formatter.format(timestamp);
}

const drawingGroup = 'analogue-drawings';
const overlayName = (kind: DrawingKind) => `analogue-${kind}`;
const positionEntryOverlay = 'analogue-position-touch-entry';
const stepPreviewOverlay = 'analogue-step-touch-preview';
registerOverlay<{kind:DrawingKind;style?:DrawingStyle;text?:string;cursor?:number;position?:PositionFigureOptions}>({
  name:stepPreviewOverlay,totalStep:2,
  needDefaultPointFigure:false,needDefaultXAxisFigure:false,needDefaultYAxisFigure:false,
  createPointFigures:({overlay,coordinates,bounding})=>{
    const item = overlay.extendData;
    const preview = item ? drawingFigures(item.kind,coordinates,bounding,item.text??'',item.position,item.style,false,false,
      overlay.points as Anchor[]) : [];
    const cursor=item?.cursor===undefined?undefined:coordinates[item.cursor];
    if(cursor){
      const {x,y}=cursor;
      for (const pair of [[{x:0,y},{x:bounding.width,y}],[{x,y:0},{x,y:bounding.height}]]) {
        preview.push({type:'line',attrs:{coordinates:pair},styles:{color:'#528afa',size:1,style:'dashed',dashedValue:[4,4]}});
      }
    }
    return [...preview,...coordinates.map(({x,y}):OverlayFigure=>({
      type:'circle',attrs:{x,y,r:4},styles:{color:'#ffffff',borderColor:selectionBlue,borderSize:1.5,style:'stroke_fill'}
    }))].map(figure=>({...figure,ignoreEvent:true}));
  }
});
registerOverlay({
  name: positionEntryOverlay, totalStep: 2,
  needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
  createPointFigures: ({ coordinates }) => coordinates.map(({ x, y }) => ({
    type: 'circle', attrs: { x, y, r: 5 }, ignoreEvent: true,
    styles: { style: 'stroke_fill', color: '#ffffff', borderColor: selectionBlue, borderSize: 1.5 }
  }))
});
type OverlayData = { screen?:Drawing['screen']; origin?:Anchor; text: string; selected: boolean; hovered: boolean; style: DrawingStyle; editing?: boolean; markerDuration?: number; attachment?:string;
  position?: { settings: PositionSettings; spec: ReturnType<typeof positionSpec> } };
type DrawingEdit = Partial<Pick<Drawing, 'screen' | 'kind' | 'name' | 'text' | 'anchors' | 'locked' | 'hidden' | 'position' | 'crossingAlert'>> & { style?: Partial<DrawingStyle> };
type LayerMove = 'front' | 'back' | 'forward' | 'backward';
type DrawingChange = DrawingEdit | ((drawing: Drawing) => DrawingEdit | undefined);
type HistoryEntry = { id: string; before?: Drawing; after?: Drawing; styleChanged?: boolean };
type ReplayGroup = (direction: HistoryDirection) => void;
type HistoryStep = { entries: HistoryEntry[]; order: number; replayGroup?: ReplayGroup };
type DrawingHistory = Record<HistoryDirection, HistoryStep[]>;
type DrawingStore = Pick<DrawingStoreApi, 'drawings' | 'saveDrawing' | 'applyDrawings'>;
type DrawingOptions = {
  interval?: () => Interval;
  defaults?: (kind: DrawingKind) => Pick<Drawing, 'style' | 'position'>;
  onPlotDrawingClick?: () => void;
  cancelNote?: () => void;
  rememberStyle?: (drawing: Drawing) => void;
  onHistoryChange?: (undo: boolean, redo: boolean) => void;
  onHistoryRecord?: (instrument: Instrument) => void;
  groupFlags?: (id: string) => { hidden: boolean; locked: boolean } | undefined;
  prepareVisibility?: (ids: readonly string[]) => {changes: Map<string,boolean>; replayGroup?: ReplayGroup};
  rememberRemovalOrder?: () => ReplayGroup | undefined;
};
const positionMarks = new WeakMap<object, {
  key: string; bars: readonly KLineData[]; length: number; last: KLineData | undefined; mark: PositionMark | undefined;
}>();
const measurePositionLabel = (text: string, size: number) => utils.calcTextWidth(text, size, '600', 'sans-serif');

type LabelBox = { id: string; x: number; y: number; right: number; bottom: number };
const labelPasses = new WeakMap<Chart, { seen: Set<string>; boxes: LabelBox[] }>();

function filterOverlappingLabels(chart: Chart, id: string, figures: ReturnType<typeof drawingFigures>,
  keepPositionLabels: boolean, style?: DrawingStyle) {
  let pass = labelPasses.get(chart);
  if (!pass || pass.seen.has(id)) {
    // KLineCharts draws the visible overlays synchronously, in their stacking order.
    const current = { seen:new Set<string>(), boxes:[] as LabelBox[] };
    labelPasses.set(chart,current);
    queueMicrotask(() => { if (labelPasses.get(chart) === current) labelPasses.delete(chart); });
    pass = current;
  }
  pass.seen.add(id);
  const {boxes} = pass;
  const reserve = (box: LabelBox) => {
    // Position metrics must stay available when they cross other drawings during an edit.
    if (!keepPositionLabels && boxes.some(other=>other.id!==id && box.x<other.right && box.right>other.x && box.y<other.bottom && box.bottom>other.y)) return false;
    boxes.push(box);
    return true;
  };
  let summaryVisible = true;
  return figures.filter(figure => {
    if (figure.key === 'position-summary') {
      const {x,y,width,height} = figure.attrs as {x:number;y:number;width:number;height:number};
      summaryVisible = reserve({id,x,y,right:x+width,bottom:y+height});
      return summaryVisible;
    }
    if (figure.key === 'position-summary-row') return summaryVisible;
    if (figure.type !== 'text') return true;
    const { text,x,y,align,baseline } = figure.attrs as { text?:string;x:number;y:number;align?:string;baseline?:string };
    if (!text || !Number.isFinite(x) || !Number.isFinite(y)) return true;
    const ink = figure.styles as { size?:number; weight?:string;family?:string; paddingLeft?:number; paddingRight?:number } | undefined;
    const size = ink?.size ?? style?.fontSize ?? 12;
    const width = utils.calcTextWidth(text,size,ink?.weight ?? 'normal',ink?.family ?? 'sans-serif') +
      (ink?.paddingLeft ?? 0) + (ink?.paddingRight ?? 0);
    const left = x - (align === 'center' ? width/2 : align === 'right' ? width : 0);
    const top = y - (baseline === 'middle' ? size/2 : baseline === 'bottom' ? size : 0);
    return reserve({ id,x:left-2,y:top-2,right:left+width+2,bottom:top+size+2 });
  });
}

function markerPixelsForSingleCandle(chart: Chart, overlay: OverlayEvent<OverlayData>['overlay'], coordinates: { x: number; y: number }[]) {
  if (overlay.extendData?.markerDuration === undefined || chart.getDataList().length !== 1) return coordinates;
  const points = markerPixels(chart, readAnchors(chart, overlay.points), overlay.extendData.markerDuration);
  return Array.isArray(points) ? coordinates.map((point, index) => ({ ...point, x: points[index]?.x ?? point.x })) : coordinates;
}

for (const kind of TOOLS) {
  registerOverlay<OverlayData>({
    name: overlayName(kind),
    totalStep: isFreehand(kind) ? 2 : isPositionKind(kind) ? 2 : DRAWING_ANCHORS[kind] + 1,
    drawingMode: isFreehand(kind) ? 'continuous' : 'step',
    needDefaultPointFigure: kind !== 'zone' && !isTextTool(kind) && !isFreehand(kind),
    needDefaultXAxisFigure: false,
    createXAxisFigures({ overlay, coordinates, bounding, chart }) {
      if(isScreenNote(kind))return [];
      if (!overlay.extendData?.selected || chart.getSize('candle_pane','main')?.height === 0) return [];
      const anchors = new Map<number, number>();
      markerPixelsForSingleCandle(chart, overlay, coordinates).forEach(({x}, index) => {
        const time = overlay.points[index]?.timestamp;
        if (Number.isFinite(x) && time !== undefined && !anchors.has(x)) anchors.set(x,time);
      });
      const xs = [...anchors.keys()];
      if (!xs.length) return [];
      const left = Math.max(0, Math.min(...xs)), right = Math.min(bounding.width, Math.max(...xs));
      const band = right > left ? [{
        type:'rect', attrs:{x:left,y:0,width:right-left,height:bounding.height},
        styles:{style:'fill',color:selectionBlue+'40'},ignoreEvent:true
      }] : [];
      const labelXs = isFreehand(kind) ? [...new Set([Math.min(...xs), Math.max(...xs)])] : xs;
      const labels = labelXs.filter(x=>x>=0 && x<=bounding.width).map(x => {
        const text = formatTimeLabel(anchors.get(x)!,chart);
        const halfWidth = text.length * 3.25 + 5;
        return { type:'text', attrs:{x:Math.max(halfWidth,Math.min(x,bounding.width-halfWidth)),y:0,text,align:'center'},
          styles:{style:'fill', color:'#ffffff', backgroundColor:selectionBlue, size:11,
            paddingLeft:4,paddingRight:4,paddingTop:3,paddingBottom:3,borderRadius:2}, ignoreEvent:true };
      });
      return [...band,...labels];
    },
    needDefaultYAxisFigure: false,
    createYAxisFigures({ overlay, coordinates, bounding, chart }) {
      if(isScreenNote(kind))return [];
      if (isPositionKind(kind)) {
        if (!overlay.extendData?.position || overlay.extendData.style.labels === false || coordinates.length !== 4) return [];
        const width = chart.getSize(paneId,'main')?.width;
        const [start,,,end] = overlay.points;
        const points = chart.convertToPixel([{timestamp:start.timestamp},{timestamp:end.timestamp}],{paneId});
        if (width !== undefined && Array.isArray(points) && ((points[1]?.x ?? 0) < 0 || (points[0]?.x ?? 0) > width)) return [];
        const style = { ...DEFAULT_POSITION_STYLE, ...overlay.extendData.style };
        const colors = [DEFAULT_POSITION_STYLE.stroke,positionBadgeColor(style.riskColor),positionBadgeColor(style.rewardColor)];
        const precision = chart.getSymbol()?.pricePrecision ?? 2;
        return coordinates.slice(0,3).flatMap(({y},i) => {
          const value = overlay.points[i].value;
          if (value === undefined || y<0 || y>bounding.height) return [];
          return [{type:'text',attrs:{x:0,y,text:drawingAxisPrice(value,precision),baseline:'middle'},
            styles:{style:'fill',color:'#fff',backgroundColor:colors[i],family:CHART_FONT,size:11,
              paddingLeft:4,paddingRight:4,paddingTop:2,paddingBottom:2,borderRadius:2},ignoreEvent:true}];
        });
      }
      if (!overlay.extendData?.selected || kind === 'verticalLine') return [];
      const ys = coordinates.map(point => point.y);
      if (!ys.length) return [];
      const min = Math.min(...ys), max = Math.max(...ys);
      const precision = chart.getSymbol()?.pricePrecision ?? 2;
      const labels = [...new Set([min,max])].map(y => {
        const value = overlay.points[ys.indexOf(y)].value;
        return {
          type:'text', attrs:{ x:0,y,text:value===undefined?undefined:drawingAxisPrice(value,precision),baseline:'middle' },
          styles:{ style:'fill',color:'#ffffff',backgroundColor:selectionBlue,size:11,paddingLeft:3,paddingRight:3 },ignoreEvent:true
        };
      });
      return [{type:'rect',attrs:{x:0,y:min,width:bounding.width,height:max-min},styles:{style:'fill',color:selectionBlue+'40'},ignoreEvent:true}, ...labels];
    },
    createPointFigures({ chart, coordinates, bounding, overlay }) {
      // One-click lines have no fixed anchor until the user places them.
      if (overlay.currentStep === 1 && (kind === 'level' || kind === 'horizontalRay' || kind === 'verticalLine')) return [];
      coordinates = markerPixelsForSingleCandle(chart, overlay, coordinates);
      const data = overlay.extendData;
      if(data?.screen && data.origin && coordinates[0]){
        const pixels=chart.convertToPixel([data.origin],{paneId});
        const origin=Array.isArray(pixels)?pixels[0]:pixels;
        if(origin?.x!=null&&origin.y!=null){
          const position=screenPosition(bounding,coordinates[0],{x:origin.x,y:origin.y},data.screen);
          coordinates=[screenPixel(bounding,position)];
        }else coordinates=[screenPixel(bounding,data.screen)];
      }
      const position: PositionFigureOptions | undefined = data?.position && {
        ...data.position, style:data.style, anchors:readAnchors(chart,overlay.points),
        showDetails:data.selected || data.hovered,measureLabel:measurePositionLabel
      };
      if (position && isPositionKind(kind)) {
        const bars = chart.getDataList();
        const key = position.anchors.map(({timestamp,value}) => `${timestamp}:${value}`).join('|');
        const last = bars.at(-1);
        let cached = positionMarks.get(overlay);
        // History reloads replace the array. Live updates append or replace its last candle.
        if (!cached || cached.key !== key || cached.bars !== bars || cached.length !== bars.length || cached.last !== last) {
          cached = { key, bars, length:bars.length, last, mark:positionMark(kind,position.anchors,bars) };
          positionMarks.set(overlay,cached);
        }
        const { mark } = cached;
        if (mark) {
          const points = chart.convertToPixel([{timestamp:mark.enteredAt},mark],{paneId});
          if (Array.isArray(points)) {
            const [start, pixel] = points;
            if (start?.x !== undefined && pixel?.x !== undefined && pixel.y !== undefined) {
              position.progress = { entryX:start.x, pixel:{x:pixel.x,y:pixel.y}, value:mark.value, state:mark.state };
            }
          }
        }
      }
      const added = isAddedDrawing(kind);
      const figures: OverlayFigure[] = isTextTool(kind) ?
        drawingFigures(kind, coordinates, bounding, data?.style.labels === false ? '' : data?.text,
          undefined, data?.style, data?.editing, data?.selected)
        : isPositionKind(kind) && coordinates.length === 2
        ? [{ type: 'line', attrs: { coordinates: [coordinates[0], { x: coordinates[1].x, y: coordinates[0].y }] } }]
        : filterOverlappingLabels(chart, overlay.id,
          drawingFigures(kind, coordinates, bounding, data?.style.labels === false ? '' : data?.text,
            position, data?.style, data?.editing, data?.selected, added || kind==='fibRetracement' || kind==='fibExtension' ? readAnchors(chart,overlay.points) : undefined,
            added && drawingUsesSeries(kind) ? drawingSeries(chart) : undefined), isPositionKind(kind), data?.style);
      const zoneDraft = kind === 'zone' && overlay.currentStep > 0;
      if (!isTextTool(kind) && (data?.selected || data?.hovered || zoneDraft) && !overlay.lock) {
        if (kind === 'zone' && coordinates.length === 2) {
          const handles = zoneHandles(coordinates[0], coordinates[1]);
          figures.push(...(zoneDraft ? handles.map(handle => ({ ...handle, ignoreEvent: true })) : handles));
        }
        else figures.push(...(isFreehand(kind) && coordinates.length > 1 ? [coordinates[0], coordinates.at(-1)!] : coordinates).map(({ x, y }) => ({
          type: 'circle', attrs: { x, y, r: 3 }, ignoreEvent: true,
          styles: { style: 'stroke_fill', color: '#ffffff', borderColor: selectionBlue, borderSize: 1.25 }
        })));
      }
      const targets = data ? drawingHitTargets(chart, overlay.id, figures, data.style, data.selected) : figures;
      if (kind==='chartImage' && data?.attachment && coordinates[0] && coordinates[1]) {
        const image = attachmentFigure(chart,data.attachment,coordinates[0],coordinates[1]);
        if (image) targets.unshift(image);
      }
      return kind === 'zone' ? keepWicksVisible(chart, bounding, overlay.styles, targets) : targets;
    }
  });
}

function readAnchors(chart: Chart, points: OverlayEvent<unknown>['overlay']['points']): Anchor[] {
  return points.flatMap(point => {
    const timestamp = point.timestamp ?? chart.getDataList()[point.dataIndex ?? -1]?.timestamp;
    return timestamp !== undefined && typeof point.value === 'number' ? [{ timestamp, value: point.value }] : [];
  });
}

function withEdit(drawing: Drawing, patch: DrawingEdit): Drawing {
  const style = patch.style ? { ...DEFAULT_DRAWING_STYLE, ...drawing.style, ...patch.style } : drawing.style;
  return { ...drawing, ...patch, style };
}

export class ChartDrawings {
  private selectedId?: string;
  private zoneTextDraft?: { id: string; text: string };
  private clipboard: Drawing[] = [];
  private raised?: { id: string; previousLevel: number };
  private hoveredId?: string;
  private pending?: Drawing;
  private touchPosition?: { id: string; entry?: Anchor };
  private touchStep?: { id: string; points: Anchor[]; redo: Anchor[] };
  private markerArmed: 'marker' | 'brush' | 'highlighter' | undefined;
  private placementDraft?: Drawing;
  private instrument?: Instrument;
  private saved = new Map<string, Drawing>();
  private snapMode: DrawingSnap = 'off';
  private temporarySnap = false;
  private drawingsHidden = false;
  onStored?:()=>void;
  private version = 0;
  private writes: Promise<void> = Promise.resolve();
  private readonly histories = new Map<Instrument, DrawingHistory>();
  private ready = false;
  onContextHit?: (drawing: Drawing, x: number, y: number) => void;
  private readonly chart: Chart;
  private readonly api: DrawingStore;
  private readonly setTool: (kind: DrawingKind | 'pointer') => void;
  private readonly setSelection: (kind?: DrawingKind) => void;
  private readonly openNote: (drawing: Drawing) => Promise<string | null>;
  private readonly report: (message: string) => void;
  private readonly onObjectsChange?: (drawings: readonly Drawing[], selected?: Drawing) => void;
  private readonly openObject?: (drawing: Drawing) => void;
  private readonly options: DrawingOptions;

  constructor(
    chart: Chart,
    api: DrawingStore,
    setTool: (kind: DrawingKind | 'pointer') => void,
    setSelection: (kind?: DrawingKind) => void,
    openNote: (drawing: Drawing) => Promise<string | null>,
    report: (message: string) => void,
    onObjectsChange?: (drawings: readonly Drawing[], selected?: Drawing) => void,
    openObject?: (drawing: Drawing) => void,
    options: DrawingOptions = {}
  ) {
    this.chart = chart;
    this.api = api;
    this.setTool = setTool;
    this.setSelection = setSelection;
    this.openNote = openNote;
    this.report = report;
    this.onObjectsChange = onObjectsChange;
    this.openObject = openObject;
    this.options = options;
  }

  get canReceiveDrawings() {
    return (!this.instrument || this.ready) && !this.pending && !this.placementDraft && !this.zoneTextDraft;
  }

  receiveDrawings(instrument:Instrument, batch:import('./model.ts').DrawingBatch) {
    const changed=new Set([...batch.removals,...batch.upserts.map(d=>d.id)]);
    const history=this.histories.get(instrument);
    if(history)for(const direction of ['undo','redo'] as const){
      history[direction]=history[direction].filter(step=>!step.entries.some(entry=>changed.has(entry.id)));
    }
    if(instrument===this.instrument && this.ready){
      for(const id of batch.removals){
        this.saved.delete(id);
        this.chart.removeOverlay({id});
        if(this.hoveredId===id)this.hoveredId=undefined;
        if(this.raised?.id===id)this.raised=undefined;
      }
      for(const drawing of batch.upserts){
        const previous=this.saved.get(drawing.id);
        this.saved.set(drawing.id,drawing);
        this.syncOverlay(drawing,previous);
      }
      if(batch.removals.some(id=>this.selectedIds.has(id)))this.selectIds([...this.selectedIds].filter(id=>this.saved.has(id)));
      else this.notify();
      this.notifyHistory();
    }
    this.onStored?.();
  }

  async show(instrument: Instrument): Promise<void> {
    const priorSelection = this.instrument === instrument ? this.selectedId : undefined;
    this.cancel();
    const version = ++this.version;
    this.ready = false;
    this.instrument = instrument;
    this.hoveredId = undefined;
    this.raised = undefined;
    this.chart.removeOverlay({ groupId: drawingGroup });
    this.saved = new Map();
    this.notifyHistory();
    this.pick(undefined);
    await this.writes;
    if (version !== this.version) return;
    const drawings = await this.api.drawings(instrument);
    if (version !== this.version) return;
    const overlays = drawings.map(drawing => {
      this.saved.set(drawing.id, drawing);
      return this.overlay(drawing);
    });
    if (overlays.length) this.chart.createOverlay(overlays);
    this.pick(priorSelection);
    this.ready = true;
    this.notifyHistory();
  }

  notifyHistory(): void {
    const history = this.instrument && this.histories.get(this.instrument);
    this.options.onHistoryChange?.(this.ready && Boolean(history && history.undo.length),
      this.ready && Boolean(history && history.redo.length));
  }

  private record(instrument: Instrument, entries: HistoryEntry[], order: number, replayGroup?: ReplayGroup): void {
    let history = this.histories.get(instrument);
    if (!history) this.histories.set(instrument, history = { undo: [], redo: [] });
    history.undo.push({ entries, order, replayGroup });
    if (history.undo.length > 100) history.undo.shift();
    history.redo.length = 0;
    this.options.onHistoryRecord?.(instrument);
    if (this.instrument === instrument) this.notifyHistory();
  }

  recordTreeMove(replay: ReplayGroup): Promise<void> {
    const owner = this.instrument;
    if (!owner || !this.ready) return Promise.resolve();
    return this.write(async order => {
      this.record(owner, [], order, replay);
    });
  }

  historyOrder(direction: HistoryDirection): number | undefined {
    return this.instrument ? this.histories.get(this.instrument)?.[direction].at(-1)?.order : undefined;
  }

  clearRedo(instrument: Instrument): void {
    const history = this.histories.get(instrument);
    if (!history?.redo.length) return;
    history.redo.length = 0;
    if (instrument === this.instrument) this.notifyHistory();
  }

  whenIdle(): Promise<void> { return this.writes; }

  replay(direction: HistoryDirection): Promise<void> {
    const instrument = this.instrument;
    const version = this.version;
    const saved = this.saved;
    if (!instrument || !this.ready) return Promise.resolve();
    return this.write(async () => {
      const history = this.histories.get(instrument);
      const step = history?.[direction].at(-1);
      if (!history || !step) return;
      const { entries, replayGroup } = step;
      const next = entries.map(entry => direction === 'undo' ? entry.before : entry.after);
      const upserts = next.flatMap(drawing => drawing ?? []);
      const removals = entries.flatMap(({id}, index) => next[index] ? [] : [id]);
      if (entries.length) await this.api.applyDrawings(instrument, { upserts, removals });
      replayGroup?.(direction);
      history[direction].pop();
      history[direction === 'undo' ? 'redo' : 'undo'].push(step);
      for (const [index, {id, styleChanged}] of entries.entries()) {
        const drawing = next[index];
        const previous = saved.get(id);
        if (drawing) saved.set(id, drawing);
        else saved.delete(id);
        if (version !== this.version) continue;
        if (!drawing) this.chart.removeOverlay({ id });
        else {
          this.syncOverlay(drawing, previous);
          if (styleChanged) this.options.rememberStyle?.(drawing);
        }
      }
      if (version !== this.version) return;
      if (removals.length) this.selectIds([...this.selectedIds].filter(id => saved.has(id)));
      else this.notify();
      this.notifyHistory();
    });
  }

  draw(kind: DrawingKind, attachment?: string, icon?:string): void {
    if (!this.instrument || this.drawingsHidden || this.chart.getDataList().length === 0) return;
    if (!validAttachment(kind,attachment)) return;
    this.cancel();
    this.pick(undefined);
    this.setTool(kind);
    if (isFreehand(kind)) {
      this.markerArmed = kind;
      return;
    }
    this.startDraft(kind,attachment,icon);
  }

  startMarkerStroke(): void {
    if (this.markerArmed && !this.pending) this.startDraft(this.markerArmed);
  }

  cancelFreehandStroke(): void {
    const draft = this.pending;
    if (!draft || !isFreehand(draft.kind)) return;
    this.chart.removeOverlay({id:draft.id});
    this.pending = undefined;
  }

  private startDraft(kind: DrawingKind,attachment?:string,icon?:string): void {
    const id = crypto.randomUUID();
    const drawing = {...this.newDrawing(id,kind,[]),attachment};
    if(kind==='chartIcon')drawing.text=icon||'★';
    if (kind === 'chartPublication' && attachment) drawing.text = publicationUrl(attachment)?.hostname ?? '';
    this.pending = drawing;
    if (this.chart.createOverlay(this.overlay(drawing)) === null) this.cancel();
  }

  get touchPlacementId(): string | undefined { return this.touchPosition?.id ?? this.touchStep?.id; }

  beginStepTouch(): string | undefined {
    const draft = this.pending;
    if (!draft || isPositionKind(draft.kind) || isFreehand(draft.kind)) return;
    if (!this.touchStep) {
      const overlay = this.chart.getOverlays({id:draft.id})[0];
      const points = overlay ? readAnchors(this.chart,overlay.points.slice(0,Math.max(0,overlay.currentStep-1))) : [];
      this.chart.removeOverlay({id:draft.id});
      this.touchStep = {id:draft.id,points,redo:[]};
      this.showTouchStep(draft,points);
    }
    return draft.id;
  }

  previewTouchPoint(pageX:number,pageY:number) {
    const draft=this.pending;
    if(!draft || draft.id!==this.touchPlacementId) return;
    const anchor=this.touchAnchor(pageX,pageY);
    if(!anchor) return;
    const fixed=this.touchStep?.points ?? [];
    let points=[...fixed,anchor];
    let position:PositionFigureOptions|undefined;
    const style=this.overlayData(draft).style;
    if(isPositionKind(draft.kind)){
      if(anchor.value<=0) return;
      points=this.positionPlacement(draft.kind,[anchor]);
      position={style,anchors:points,settings:draft.position??DEFAULT_POSITION_SETTINGS,spec:positionSpec(this.instrument!)};
    }
    const shape={id:draft.id,points,extendData:{kind:draft.kind,style,cursor:fixed.length,position,text:draft.kind==='chartIcon'?draft.text:''}};
    if(this.chart.getOverlays({id:draft.id}).length) this.chart.overrideOverlay(shape);
    else this.chart.createOverlay({...shape,name:stepPreviewOverlay,paneId,lock:true,styles:this.overlayStyles(draft)});
  }

  private showTouchStep(draft:Drawing,points:Anchor[]) {
    this.notifyHistory();
    this.chart.removeOverlay({id:draft.id});
    if (points.length) this.chart.createOverlay({id:draft.id,name:stepPreviewOverlay,paneId,lock:true,points,
      styles:this.overlayStyles(draft),extendData:{kind:draft.kind,style:draft.style}});
  }

  private completeTouchStep(draft:Drawing,points:Anchor[]) {
    this.touchStep = undefined;
    this.notifyHistory();
    this.chart.removeOverlay({id:draft.id});
    // The inline note editor needs its own overlay before saving the text.
    const note = isTextTool(draft.kind) && points.length === 1;
    if (note) this.chart.createOverlay(this.overlay({...draft,anchors:points}));
    void this.saveAnchors(draft,points,true,!note).catch(error=>this.report((error as Error).message));
  }

  placeStepTap(id:string,pageX:number,pageY:number) {
    const draft=this.pending, step=this.touchStep;
    if (draft?.id !== id || step?.id !== id) return;
    const anchor = this.touchAnchor(pageX,pageY);
    if (!anchor) return;
    if (isMultiPointDrawing(draft.kind) && step.points.at(-1)?.timestamp===anchor.timestamp &&
        step.points.at(-1)?.value===anchor.value) return;
    step.redo.length=0;
    step.points.push(anchor);
    if (step.points.length >= DRAWING_ANCHORS[draft.kind]) this.completeTouchStep(draft,step.points);
    else this.showTouchStep(draft,step.points);
  }

  get draftHistory() {
    const step=this.touchStep;
    return step && {undo:step.points.length>0,redo:step.redo.length>0};
  }

  replayDraft(direction:HistoryDirection) {
    const step=this.touchStep, draft=this.pending;
    if (!step || !draft || draft.id!==step.id) return false;
    const [from,to]=direction==='undo' ? [step.points,step.redo] : [step.redo,step.points];
    const point=from.pop();
    if (point) {
      to.push(point);
      this.showTouchStep(draft,step.points);
    }
    return true;
  }

  private touchAnchor(pageX:number,pageY:number) {
    const offset = pricePlotOffset(this.chart,{pageX,pageY});
    if (!offset) return;
    const points = this.chart.convertFromPixel([offset],{paneId});
    const point = Array.isArray(points) ? points[0] : undefined;
    if (!point) return;
    const [anchor] = readAnchors(this.chart,[{...point,value:snapAnchorPrice(this.chart,point,this.magnetMode)}]);
    if (anchor && Number.isFinite(anchor.value)) return anchor;
  }

  beginPositionTouch(): string | undefined {
    const draft = this.pending;
    if (!draft || !isPositionKind(draft.kind)) return;
    if (!this.touchPosition) {
      const overlay = this.chart.getOverlays({ id: draft.id })[0];
      const entry = overlay && overlay.currentStep > 1 ? readAnchors(this.chart, overlay.points.slice(0, 1))[0] : undefined;
      // The app owns position taps once touched. The chart still handles pan and pinch.
      this.chart.removeOverlay({ id: draft.id });
      this.touchPosition = { id: draft.id, entry };
      for (const id of this.saved.keys()) this.chart.overrideOverlay({ id, lock: true });
      if (entry) this.showTouchEntry(draft.id, entry);
    }
    return draft.id;
  }

  private showTouchEntry(id: string, anchor: Anchor): void {
    this.chart.createOverlay({ id, name: positionEntryOverlay, paneId, lock: true, points: [anchor] });
  }

  private endPositionTouch(): void {
    if (!this.touchPosition) return;
    this.touchPosition = undefined;
    for (const item of this.saved.values()) this.chart.overrideOverlay({ id: item.id, lock: this.isLocked(item) });
  }

  placePositionTap(id: string, pageX: number, pageY: number): boolean {
    const draft = this.pending;
    const touch = this.touchPosition;
    if (draft?.id !== id || touch?.id !== id || !isPositionKind(draft.kind)) return false;
    const anchor = this.touchAnchor(pageX,pageY);
    if (!anchor || !Number.isFinite(anchor.value) || anchor.value <= 0) return false;
    this.endPositionTouch();
    this.chart.removeOverlay({ id });
    void this.saveAnchors(draft, [anchor], true, true).catch(error => this.report((error as Error).message));
    return false;
  }

  beginExactPlacement(kind: DrawingKind): Drawing | undefined {
    if (!this.ready || this.drawingsHidden || isFreehand(kind) || isAttachmentDrawing(kind)) return;
    const bars = this.chart.getDataList();
    if (!bars.length) return;
    const { from, to } = this.chart.getVisibleRange();
    const final = Math.min(bars.length - 1, Math.max(0, Math.floor(to) - 1));
    const first = Math.max(0, Math.min(final - 1, Math.max(Math.floor(from), final - 18)));
    const start = bars[first];
    const end = bars[final];
    const span = (bars.at(-1)!.timestamp - (bars.at(-2)?.timestamp ?? bars.at(-1)!.timestamp)) || 300_000;
    const endTime = Math.max(end.timestamp, start.timestamp + (first === final ? span : 0));
    const count = minimumDrawingAnchors(kind);
    const rise = Math.max(start.high - start.low, Math.abs(start.close) * .01, .000001);
    const anchors = isPositionKind(kind) ? this.positionPlacement(kind, [
      { timestamp: start.timestamp, value: start.close }, { timestamp: endTime, value: start.close }
    ]) : [{ timestamp: count === 1 ? end.timestamp : start.timestamp, value: count === 1 ? end.close : start.close }];
    if (!isPositionKind(kind) && count > 1) {
      anchors.push({ timestamp: endTime, value: end.close !== start.close ? end.close : start.close + rise });
      if (count > 2) anchors.push({timestamp:start.timestamp,value:start.close-rise});
      for (let index=3; index<count; index++) {
        anchors.push({timestamp:start.timestamp+Math.round((endTime-start.timestamp)*(index-1)/(count-1)),
          value:start.close + (index%2 ? rise : -rise)});
      }
    }
    this.cancel();
    const draft = this.newDrawing(crypto.randomUUID(), kind, anchors);
    if (this.chart.createOverlay(this.overlay({ ...draft, locked: true })) === null) return;
    this.placementDraft = draft;
    return draft;
  }

  async commitExactPlacement(id: string, patch: DrawingEdit): Promise<void> {
    const draft = this.placementDraft;
    if (draft?.id !== id) throw new Error('Черновик недоступен. Выберите инструмент и начните размещение заново.');
    try {
      await this.add(withEdit(draft, patch), true);
      if (this.placementDraft === draft) this.placementDraft = undefined;
    } catch (error) {
      if (this.placementDraft === draft) this.chart.createOverlay(this.overlay({ ...withEdit(draft, patch), locked: true }));
      throw error;
    }
  }

  private newDrawing(id: string, kind: DrawingKind, anchors: Anchor[]): Drawing {
    const defaults = this.options.defaults?.(kind);
    return { id, kind, anchors, text: '', ...defaults,
      ...(isPositionKind(kind) ? { position: { ...DEFAULT_POSITION_SETTINGS, ...defaults?.position } } : {}) };
  }

  private positionPlacement(kind: PositionKind, points: readonly Anchor[]): Anchor[] {
    const spec = positionSpec(this.instrument!);
    const [entry, boundary] = points;
    const bars = this.chart.getDataList();
    const first = entry.timestamp;
    const span = Math.abs((bars.at(-1)?.timestamp ?? 0) - (bars.at(-2)?.timestamp ?? 0)) || 300_000;
    const width=this.chart.getSize(paneId,'main')?.width || 1400;
    const steps=Math.max(1,Math.round(Math.min(215,width*.35)/this.chart.getBarSpace().bar));
    const last = boundary ? Math.max(boundary.timestamp,first+span) : first+steps*span;
    const pixel = this.chart.convertToPixel([entry], { paneId });
    const y = Array.isArray(pixel) ? pixel[0]?.y : undefined;
    const shifted = y === undefined ? undefined : this.chart.convertFromPixel([{ y: y + Math.min(92,(this.chart.getSize(paneId,'main')?.height || 600)*.18) }], { paneId });
    const beyond = Array.isArray(shifted) ? shifted[0]?.value : undefined;
    const rawDistance = Math.max(spec.tickSize * 2, Math.min(entry.value / 4, Math.abs(entry.value - (beyond ?? entry.value * .99))));
    const distance=Math.round(rawDistance/spec.tickSize)*spec.tickSize;
    const price=Math.round(entry.value/spec.tickSize)*spec.tickSize;
    const direction = kind === 'longPosition' ? 1 : -1;
    return normalizePositionAnchors(kind, [
      { timestamp: first, value: entry.value },
      { timestamp: first, value: price - direction * distance },
      { timestamp: first, value: price + direction * distance },
      { timestamp: last, value: entry.value }
    ], spec);
  }

  cancel(): void {
    this.options.cancelNote?.();
    if (this.pending) this.chart.removeOverlay({ id: this.pending.id });
    this.pending = undefined;
    if (this.touchStep) {
      this.touchStep = undefined;
      this.notifyHistory();
    }
    this.endPositionTouch();
    this.markerArmed = undefined;
    if (this.placementDraft) this.clearPreview(this.placementDraft.id);
    this.setTool('pointer');
  }

  finishDrawing(): boolean {
    const drawing = this.pending;
    if (this.markerArmed) {
      this.markerArmed = undefined;
      if (drawing && isFreehand(drawing.kind)) this.finishMarkerStroke();
      else this.cancel();
      return true;
    }
    if (!drawing || !isMultiPointDrawing(drawing.kind)) return false;
    if (this.touchStep?.id === drawing.id) {
      this.completeTouchStep(drawing,this.touchStep.points);
      return true;
    }
    const overlay = this.chart.getOverlays({ id: drawing.id })[0];
    // The current step is the moving preview. Only earlier steps were placed by clicking.
    const points = overlay?.points.slice(0, Math.max(0, overlay.currentStep - 1)) ?? [];
    this.chart.removeOverlay({ id: drawing.id });
    void this.saveAnchors(drawing, points, true, true).catch(error => this.report((error as Error).message));
    return true;
  }

  finishMarkerStroke(): void {
    const drawing = this.pending;
    if (!drawing || !isFreehand(drawing.kind)) return;
    const points = this.chart.getOverlays({ id: drawing.id })[0]?.points ?? [];
    this.chart.removeOverlay({ id: drawing.id });
    void this.saveAnchors(drawing, points, true, true).catch(error => this.report((error as Error).message));
  }

  private trackMarker({ overlay, pageX, pageY }: OverlayEvent<unknown>, complete = false): void {
    if (pageX === undefined || pageY === undefined) return;
    const offset = pricePlotOffset(this.chart, { pageX, pageY });
    if (!offset) {
      if (!complete) overlay.points.pop();
      return;
    }
    const mode = this.magnetMode;
    const candles = this.chart.convertFromPixel([offset], { paneId });
    const candle = Array.isArray(candles) ? candles[0] : undefined;
    if (candle?.dataIndex !== undefined && candle.value !== undefined) {
      const point: typeof candle | undefined = complete ? {} : overlay.points.at(-1);
      if (!point) return;
      const snapped = snapAnchorPrice(this.chart, candle, mode);
      if (candle.timestamp !== undefined && snapped !== undefined && (mode === 'strong' || snapped !== candle.value)) {
        Object.assign(point, { timestamp: candle.timestamp, dataIndex: candle.dataIndex, value: snapped });
      } else {
        // The native continuous event measures from the candle edge. Map the pointer from the candle center.
        const pixel = this.chart.convertToPixel({ dataIndex: candle.dataIndex }, { paneId });
        if (!Array.isArray(pixel) && pixel.x !== undefined) {
          const index = candle.dataIndex + (offset.x - pixel.x) / this.chart.getBarSpace().bar;
          point.dataIndex = index;
          point.timestamp = markerTimeAtIndex(this.chart.getDataList(), index, this.markerDuration);
          point.value = candle.value;
        }
      }
      if (complete && point.timestamp !== undefined) overlay.points.push(point);
    }
    if (overlay.points.length > DRAWING_ANCHORS.marker) {
      // Retain both ends when reducing a very long stroke to fit the saved format.
      overlay.points = overlay.points.filter((_, index, points) => index % 2 === 0 || index === points.length - 1);
    }
  }

  private get markerDuration(): number { return DURATIONS[this.options.interval?.() ?? '5m']; }

  drawingPixels(drawing: Drawing) {
    if(drawing.screen && isScreenNote(drawing.kind)){
      const size=this.chart.getSize(paneId,'main');
      if(size)return [screenPixel(size,drawing.screen)];
    }
    return isFreehand(drawing.kind) ? markerPixels(this.chart, drawing.anchors, this.markerDuration)
      : this.chart.convertToPixel(drawing.anchors, { paneId });
  }

  readonly selectedIds = new Set<string>();
  additiveSelection = false;
  selectIds(ids: Iterable<string>): void {
    const changed = new Set(this.selectedIds);
    this.selectedIds.clear();
    for (const id of ids) if (this.saved.has(id)) this.selectedIds.add(id);
    this.selectedId = [...this.selectedIds].at(-1);
    if (this.raised?.id !== this.selectedId) {
      if (this.raised) this.chart.overrideOverlay({ id: this.raised.id, zLevel: this.raised.previousLevel });
      this.raised = undefined;
      const overlay = this.selectedId && this.chart.getOverlays?.({ id: this.selectedId })[0];
      if (overlay) {
        this.raised = { id: overlay.id, previousLevel: overlay.zLevel };
        // Keep the active drawing's native anchor controls above the other drawings.
        this.chart.overrideOverlay({ id: overlay.id, zLevel: Number.MAX_SAFE_INTEGER });
      }
    }
    for (const id of this.selectedIds) changed.add(id);
    for (const id of changed) {
      const drawing = this.saved.get(id);
      if (drawing) this.chart.overrideOverlay({ id, extendData: this.overlayData(drawing) });
    }
    this.notify();
  }
  private toggleSelection(id: string): void {
    this.selectIds(this.selectedIds.has(id) ? [...this.selectedIds].filter(item => item !== id) : [...this.selectedIds, id]);
  }
  select(id: string, additive = false): void {
    this.cancel();
    const drawing = this.saved.get(id);
    if (additive) this.toggleSelection(id);
    else this.pick(drawing?.id);
  }

  get selection(): Drawing | undefined { return this.selectedId ? this.saved.get(this.selectedId) : undefined; }

  openSettings(drawing: Drawing): void {
    this.openObject?.(drawing);
  }

  deselect(): void {
    this.cancel();
    if (this.selectedId) this.pick(undefined);
  }

  setSnapMode(mode: DrawingSnap): void {
    this.snapMode = mode;
  }

  setTemporarySnap(active: boolean): void {
    this.temporarySnap = active;
  }

  get magnetMode(): DrawingSnap { return this.temporarySnap ? 'strong' : this.snapMode; }

  get areDrawingsHidden(): boolean { return this.drawingsHidden; }

  setDrawingsHidden(hidden: boolean): void {
    if (this.drawingsHidden === hidden) return;
    this.drawingsHidden = hidden;
    this.onStored?.();
    if (hidden) {
      this.clearHover();
      this.deselect();
      this.chart.overrideOverlay({ groupId: drawingGroup, visible: false });
    } else {
      for (const [id, drawing] of this.saved) {
        this.chart.overrideOverlay({ id, visible: this.isVisible(drawing) });
      }
    }
  }

  async edit(): Promise<void> {
    const drawing = this.selectedId ? this.saved.get(this.selectedId) : undefined;
    const version = this.version;
    if (!drawing || !isTextTool(drawing.kind)) return;
    const text = await this.openNote(drawing);
    if (text !== null && version === this.version) await this.update({ text }, drawing.id);
  }

  update(change: DrawingChange, id = this.selectedId): Promise<void> {
    const instrument = this.instrument;
    const version = this.version;
    const saved = this.saved;
    if (!id || !instrument) return Promise.resolve();
    return this.write(async order => {
      const drawing = saved.get(id);
      if (!drawing) return;
      const patch = typeof change === 'function' ? change(drawing) : change;
      if (!patch) return;
      const updated = withEdit(drawing, patch);
      if (JSON.stringify(drawing) === JSON.stringify(updated)) return;
      try {
        await this.api.saveDrawing(instrument, updated);
      } catch (error) {
        if (version === this.version) this.chart.overrideOverlay(this.overlay(drawing));
        throw error;
      }
      saved.set(id, updated);
      const styleChanged = Boolean(patch.style || patch.position);
      this.record(instrument, [{ id, before: drawing, after: updated, styleChanged }], order);
      if (styleChanged) this.options.rememberStyle?.(updated);
      if (version !== this.version) return;
      this.syncOverlay(updated, drawing);
      this.notify();
    });
  }

  private syncOverlay(drawing: Drawing, previous?: Drawing): void {
    if (this.raised?.id === drawing.id) this.raised.previousLevel = drawing.layer ?? 0;
    if (previous?.kind === drawing.kind) this.chart.overrideOverlay(this.overlay(drawing));
    else {
      if (previous) this.chart.removeOverlay({ id: drawing.id });
      this.chart.createOverlay(this.overlay(drawing));
    }
  }

  flipPosition(id: string): Promise<void> {
    const instrument = this.instrument;
    if (!instrument) return Promise.resolve();
    const spec = positionSpec(instrument);
    return this.update(drawing => {
      if (!isPositionKind(drawing.kind) || this.isLocked(drawing)) return;
      const kind = drawing.kind === 'longPosition' ? 'shortPosition' : 'longPosition';
      const entry = drawing.anchors[0].value;
      const reflected = drawing.anchors.map(anchor => ({ ...anchor, value: entry + (entry - anchor.value) }));
      return { kind, anchors: normalizePositionAnchors(kind, reflected, spec) };
    }, id);
  }

  reorder(id: string, move: LayerMove): Promise<void> {
    const { instrument, version, saved } = this;
    if (!instrument || !this.ready) return Promise.resolve();
    return this.write(async order => {
      const ordered = [...saved.values()].sort((a,b) => (a.layer ?? 0) - (b.layer ?? 0));
      const index = ordered.findIndex(item => item.id === id);
      if (index < 0) return;
      const destination = move === 'front' ? ordered.length-1 : move === 'back' ? 0
        : move === 'forward' ? Math.min(index+1,ordered.length-1) : Math.max(0,index-1);
      if (index === destination) return;
      const [moved] = ordered.splice(index,1);
      ordered.splice(destination,0,moved);
      const entries = ordered.flatMap((before,layer) => before.layer === layer ? []
        : [{id:before.id,before,after:{...before,layer}}]);
      await this.api.applyDrawings(instrument,{upserts:entries.map(entry => entry.after),removals:[]});
      for (const {id,before,after} of entries) {
        saved.set(id,after);
        if (version === this.version) this.syncOverlay(after,before);
      }
      this.record(instrument,entries,order);
      if (version === this.version) {
        // Show the actual stacking order by releasing the temporary selection layer.
        this.selectIds([...this.selectedIds].filter(selected => selected !== id));
      }
    });
  }

  preview(id: string, patch: DrawingEdit): void {
    if (this.placementDraft?.id === id) {
      this.chart.overrideOverlay(this.overlay({ ...withEdit(this.placementDraft, patch), locked: true }));
      return;
    }
    const drawing = this.saved.get(id);
    if (drawing) this.chart.overrideOverlay(this.overlay(withEdit(drawing, patch)));
  }

  clearPreview(id: string): void {
    if (this.placementDraft?.id === id) {
      this.chart.removeOverlay({ id });
      this.placementDraft = undefined;
      return;
    }
    const drawing = this.saved.get(id);
    if (drawing) this.chart.overrideOverlay(this.overlay(drawing));
  }

  async latestSelected(id: string): Promise<Drawing | undefined> {
    const version = this.version;
    await this.writes;
    return version === this.version && this.selectedId === id ? this.saved.get(id) : undefined;
  }

  duplicate(id = this.selectedId): Promise<Drawing | undefined> {
    const drawing = id ? this.saved.get(id) : undefined;
    if (!drawing) return Promise.resolve(undefined);
    return this.add({ ...drawing, id: crypto.randomUUID(), locked: false, hidden: false, crossingAlert: undefined,
      name: drawing.name ? `${drawing.name.slice(0, 73)} (копия)` : undefined });
  }

  get count(): number { return this.saved.size; }
  get canPaste(): boolean { return this.ready && this.clipboard.length > 0; }

  copy(ids: readonly string[]): void {
    const items = ids.flatMap(id => this.saved.get(id) ?? []);
    if (items.length) this.clipboard = structuredClone(items);
  }

  async paste(anchor: Anchor): Promise<void> {
    const base = this.clipboard[0]?.anchors[0];
    if (!this.canPaste || !this.instrument || !base) return;
    const spec = positionSpec(this.instrument);
    const time = anchor.timestamp - base.timestamp;
    const price = anchor.value - base.value;
    const copies = this.clipboard.map(item => {
      const anchors = item.anchors.map(point => ({ timestamp:point.timestamp+time, value:point.value+price }));
      return { ...item, id:crypto.randomUUID(), anchors:isPositionKind(item.kind) ? normalizePositionAnchors(item.kind,anchors,spec) : anchors,
        locked:false, hidden:false, crossingAlert:undefined };
    });
    const version = this.version;
    const added = await Promise.all(copies.map(item => this.add(item)));
    if (version === this.version) this.selectIds(added.flatMap(item => item ? [item.id] : []));
  }

  addChartMarker(kind: 'level' | 'verticalLine', anchor: Anchor): Promise<Drawing | undefined> {
    if (!this.ready) return Promise.resolve(undefined);
    return this.add({ ...this.newDrawing(crypto.randomUUID(),kind,[anchor]), crossingAlert:kind === 'level' || undefined });
  }

  removeAll(): Promise<void> { return this.removeMany([...this.saved.keys()]); }

  actionIds(id?: string): string[] {
    return id && !this.selectedIds.has(id) ? [id] : [...this.selectedIds];
  }

  actionState(ids: readonly string[]) {
    let allHidden = true, allLocked = true, canLock = false;
    for (const id of ids) {
      const item = this.saved.get(id);
      if (!item) continue;
      const group = this.options.groupFlags?.(id);
      if (!item.hidden && !group?.hidden) allHidden = false;
      if (!group?.locked) {
        canLock = true;
        if (!item.locked) allLocked = false;
      }
    }
    return { allHidden, allLocked, canLock };
  }

  toggleMany(ids: readonly string[], property: 'locked' | 'hidden'): Promise<void> {
    const instrument = this.instrument;
    const version = this.version;
    const saved = this.saved;
    if (!instrument || !this.ready || !ids.length) return Promise.resolve();
    // Capture membership before a tab switch, but read values in write order so
    // a rapid second click reverses the first even while SQLite is still busy.
    const targets = [...new Set(ids)].filter(id => saved.has(id) &&
      (property !== 'locked' || !this.options.groupFlags?.(id)?.locked));
    if (!targets.length) return Promise.resolve();
    const prepare = property === 'hidden' ? this.options.prepareVisibility : undefined;
    const initial = prepare?.(targets);
    return this.write(async order => {
      const legacy = initial?.replayGroup && version === this.version ? prepare?.(targets) : initial;
      const changes = legacy?.changes ?? new Map<string,boolean>();
      const replayGroup = legacy?.replayGroup;
      const enable = targets.some(id => {
        const item = saved.get(id);
        return item && !item[property] && !changes.has(id);
      });
      for (const id of targets) changes.set(id,enable);
      const entries = [...changes].flatMap(([id, value]) => {
        const before = saved.get(id);
        // Replaying an old group mask must also repaint members whose stored flag did not change.
        return before && (replayGroup || Boolean(before[property]) !== value)
          ? [{ id, before, after: { ...before, [property]: value } }] : [];
      });
      if (!entries.length && !replayGroup) return;
      if (entries.length) await this.api.applyDrawings(instrument, { upserts: entries.map(entry => entry.after), removals: [] });
      replayGroup?.('redo');
      for (const { id, after } of entries) saved.set(id, after);
      this.record(instrument, entries, order, replayGroup);
      if (version !== this.version) return;
      this.refreshGroupState([...changes.keys()]);
    });
  }

  crossedLevels(instrument: Instrument, before: number | undefined, after: number): Drawing[] {
    if (this.instrument !== instrument || before === undefined) return [];
    return [...this.saved.values()].filter(drawing => {
      if (!drawing.crossingAlert) return false;
      const levels = drawing.kind === 'zone' ? drawing.anchors : drawing.anchors.slice(0,1);
      return levels.some(({ value }) => before < value && after >= value || before > value && after <= value);
    });
  }

  nudge(horizontal: number, vertical: number): Promise<void> {
    const version = this.version;
    return this.update(drawing => {
      if (this.isLocked(drawing) || !this.isVisible(drawing) || version !== this.version) return;
      const points = this.drawingPixels(drawing);
      if (!Array.isArray(points)) return;
      const shift = horizontal * this.chart.getBarSpace().bar;
      const values = this.chart.convertFromPixel(points.map(({ x, y }) => ({
        x: x === undefined ? undefined : x + shift,
        y: y === undefined ? undefined : y + vertical
      })), { paneId });
      if (!Array.isArray(values)) return;
      const bars = this.chart.getDataList();
      const timestamp = (anchor: Anchor, index: number) => {
        if (!horizontal) return anchor.timestamp;
        if (!isFreehand(drawing.kind)) return values[index]?.timestamp ?? anchor.timestamp;
        return markerTimeAtIndex(bars, markerIndexAtTime(bars, anchor.timestamp, this.markerDuration) + horizontal, this.markerDuration);
      };
      const anchors = drawing.anchors.map((anchor, index) => ({
        timestamp: timestamp(anchor, index),
        value: vertical ? values[index]?.value ?? anchor.value : anchor.value
      }));
      return { anchors: isPositionKind(drawing.kind)
        ? normalizePositionAnchors(drawing.kind, anchors, positionSpec(this.instrument!)) : anchors };
    });
  }

  remove(id = this.selectedId): Promise<void> {
    return this.removeMany(id ? [id] : []);
  }

  removeMany(ids: readonly string[], replayGroup?: ReplayGroup): Promise<void> {
    const instrument = this.instrument;
    const version = this.version;
    const saved = this.saved;
    if ((!ids.length && !replayGroup) || !instrument || !this.ready) return Promise.resolve();
    const restoreOrder = !replayGroup && ids.length > 1 ? this.options.rememberRemovalOrder?.() : undefined;
    return this.write(async order => {
      const entries = [...new Set(ids)].flatMap(id => {
        const before = saved.get(id);
        return before ? [{ id, before }] : [];
      });
      if (!entries.length && !replayGroup) return;
      if (entries.length) await this.api.applyDrawings(instrument, { upserts: [], removals: entries.map(({ id }) => id) });
      for (const { id } of entries) saved.delete(id);
      replayGroup?.('redo');
      this.record(instrument, entries, order, replayGroup ?? restoreOrder);
      if (version !== this.version) return;
      for (const { id } of entries) this.chart.removeOverlay({ id });
      this.selectIds([...this.selectedIds].filter(id => saved.has(id)));
    });
  }

  private write(action: (order: number) => Promise<void>): Promise<void> {
    const order = nextHistoryOrder();
    const write = this.writes.then(() => action(order));
    this.writes = write.catch(() => undefined);
    void write.then(()=>this.onStored?.(),()=>{});
    return write;
  }

  private notify(): void {
    const selected = this.selectedId ? this.saved.get(this.selectedId) : undefined;
    this.setSelection(selected?.kind);
    this.onObjectsChange?.([...this.saved.values()], selected);
  }

  private pick(id: string | undefined): void {
    this.selectIds(id ? [id] : []);
  }

  previewZoneText(draft?: { id: string; text: string }): void {
    const previous = this.zoneTextDraft;
    this.zoneTextDraft = draft;
    for (const id of new Set([previous?.id, draft?.id])) {
      const drawing = id && this.saved.get(id);
      if (drawing) this.chart.overrideOverlay({ id: drawing.id, extendData: this.overlayData(drawing) });
    }
  }

  // Inactive panes render the same figures without attaching edit handlers
  // or reading the active pane's selection, interval or position contract.
  panelOverlay(drawing: Drawing, instrument:Instrument, interval:Interval): OverlayCreate {
    return { id:drawing.id, name:overlayName(drawing.kind), paneId, groupId:drawingGroup,
      styles:this.overlayStyles(drawing), points:drawing.anchors.map(anchor=>({...anchor})),
      lock:true,fixedZLevel:true,zLevel:drawing.layer ?? 0,
      extendData:this.overlayData(drawing,instrument,interval) };
  }

  private overlayData(drawing: Drawing, previewInstrument?:Instrument, previewInterval?:Interval): OverlayData {
    const instrument = previewInstrument ?? this.instrument;
    const draft = !previewInstrument && this.zoneTextDraft?.id === drawing.id ? this.zoneTextDraft : undefined;
    const style = { ...DEFAULT_DRAWING_STYLE, ...(isPositionKind(drawing.kind) ? DEFAULT_POSITION_STYLE
      : drawing.kind === 'note' ? noteStyle : isFreehand(drawing.kind) ? freehandStyle(drawing.kind) : {}),
      ...drawing.style, ...(draft ? { labels: true } : {}) };
    return { text: draft?.text ?? drawing.text, attachment:drawing.attachment, editing: Boolean(draft), selected: !previewInstrument && this.selectedIds.has(drawing.id),
      ...(isScreenNote(drawing.kind)?{screen:drawing.screen,origin:drawing.anchors[0]}:{}),
      hovered: !previewInstrument && this.hoveredId === drawing.id, style,
      ...(isFreehand(drawing.kind) ? { markerDuration: previewInterval ? DURATIONS[previewInterval] : this.markerDuration } : {}),
      ...(isPositionKind(drawing.kind) && instrument ? {
        position: { settings: drawing.position ?? DEFAULT_POSITION_SETTINGS, spec: positionSpec(instrument) }
      } : {}) };
  }

  clearHover(): void {
    this.setHovered(undefined);
    const plot = this.chart.getDom?.(paneId, 'main');
    if (plot) delete plot.dataset.drawingCursor;
  }

  private setHovered(id: string | undefined): void {
    if (this.hoveredId === id) return;
    const previous = this.hoveredId;
    this.hoveredId = id;
    for (const hovered of [previous, id]) {
      const drawing = hovered ? this.saved.get(hovered) : undefined;
      if (drawing) this.chart.overrideOverlay({ id: drawing.id, extendData: this.overlayData(drawing) });
    }
  }

  isVisible(drawing: Drawing): boolean {
    const interval = this.options.interval?.();
    return !this.drawingsHidden && !drawing.hidden && !this.options.groupFlags?.(drawing.id)?.hidden &&
      (!interval || visibleOnInterval(drawing.style?.intervals,interval));
  }

  isLocked(drawing: Drawing): boolean {
    return Boolean(drawing.locked || this.options.groupFlags?.(drawing.id)?.locked);
  }

  refreshGroupState(ids: readonly string[]): void {
    this.onStored?.();
    if (this.hoveredId && ids.includes(this.hoveredId)) this.clearHover();
    for (const id of ids) {
      const drawing = this.saved.get(id);
      if (drawing) this.chart.overrideOverlay({ id, visible: this.isVisible(drawing), lock: this.isLocked(drawing) });
    }
    this.notify();
  }

  private overlayStyles(drawing: Drawing): OverlayCreate['styles'] {
    const style = { ...(isFreehand(drawing.kind) ? freehandStyle(drawing.kind) : DEFAULT_DRAWING_STYLE), ...drawing.style };
    const lineStyle = style.dash === 'solid' ? 'solid' : 'dashed';
    const dashes = style.dash === 'dotted' ? [1, 4] : [6, 4];
    const fill = style.fill + Math.round(style.fillOpacity * 2.55).toString(16).padStart(2, '0');
    const shape = {
      style: 'stroke_fill' as const, color: fill, borderColor: style.stroke,
      borderSize: style.width, borderStyle: lineStyle, borderDashedValue: dashes
    } as const;
    return {
      line: { color: style.stroke, size: style.width, style: lineStyle, dashedValue: dashes },
      rect: shape, polygon: shape,
      point: { color: '#ffffff', borderColor: '#2962ff', activeColor: '#ffffff', activeBorderColor: '#2962ff' },
      text: { color: style.textColor, size: drawing.kind === 'zone' ? 12 : style.fontSize ?? 12, backgroundColor: fill }
    };
  }

  private overlay(drawing: Drawing): OverlayCreate {
    const save = (event: OverlayEvent<unknown>, fresh = false) => {
      void this.saveAnchors(drawing, event.overlay.points, fresh).catch(error => this.report((error as Error).message));
      return true;
    };
    let resize: { axes: typeof zoneGrips[number]; original: OverlayEvent<unknown>['overlay']['points'] } | undefined;
    let singleCandleMarkerMove: { x: number; anchors: Anchor[] } | undefined;
    return {
      id: drawing.id, paneId, groupId: drawingGroup, name: overlayName(drawing.kind), lock: !!this.touchPosition || this.isLocked(drawing),
      fixedZLevel:true, zLevel:this.raised?.id === drawing.id ? Number.MAX_SAFE_INTEGER : drawing.layer ?? 0,
      mode: 'normal', visible: this.isVisible(drawing),
      points: drawing.anchors.map(anchor => ({ ...anchor })), extendData: this.overlayData(drawing),
      styles:this.overlayStyles(drawing),
      onDrawEnd: event => {
        if (isFreehand(drawing.kind)) this.trackMarker(event, true);
        return save(event, true);
      },
      onDrawStart: isFreehand(drawing.kind) ? event => this.trackMarker(event) : undefined,
      onDrawing: isFreehand(drawing.kind) ? event => this.trackMarker(event) : magnetPlacement(this.chart, () => this.magnetMode),
      onMouseMove: event => {
        if (this.saved.has(drawing.id) && !this.isLocked(drawing)) this.setHovered(drawing.id);
        const el = this.chart.getDom(paneId,'main');
        if (!el) return;
        const grip = /^zone-grip-(\d)$/.exec(event.figure?.key ?? '');
        const point = /point_(\d+)$/.exec(event.figure?.key ?? '');
        let cursor = 'move';
        if (grip) {
          const [a,b] = event.overlay.points;
          const cursors = ['nwse-resize','ns-resize','nesw-resize','ew-resize','nwse-resize','ns-resize','nesw-resize','ew-resize'];
          cursor = cursors[Number(grip[1])];
          if ((a.timestamp! > b.timestamp!) !== (a.value! < b.value!)) {
            if (cursor === 'nwse-resize') cursor = 'nesw-resize'; else if (cursor === 'nesw-resize') cursor = 'nwse-resize';
          }
        } else if (point && isPositionKind(drawing.kind)) cursor = point[1] === '3' ? 'ew-resize' : 'ns-resize';
        el.dataset.drawingCursor = this.isLocked(drawing) ? 'default' : cursor;
      },
      onMouseLeave: () => {
        if (this.hoveredId === drawing.id) this.clearHover();
        else if (!this.hoveredId) {
          const plot = this.chart.getDom?.(paneId, 'main');
          if (plot) delete plot.dataset.drawingCursor;
        }
      },
      onPressedMoveStart: event => {
        const grip = /^zone-grip-([0-7])$/.exec(event.figure?.key ?? '');
        resize = grip ? { axes: zoneGrips[Number(grip[1])], original: event.overlay.points.map(p => ({...p})) } : undefined;
        if (isFreehand(drawing.kind) && event.pageX !== undefined && this.chart.getDataList().length === 1) {
          singleCandleMarkerMove = { x: event.pageX, anchors: readAnchors(this.chart, event.overlay.points) };
        }
      },
      onPressedMoveEnd: event => { resize = undefined; singleCandleMarkerMove = undefined; return save(event); },
      onPressedMoving: event => {
        if (!this.additiveSelection && this.selectedId !== drawing.id) this.pick(drawing.id);
        const { points } = event.overlay;
        const mode = this.magnetMode;
        if (singleCandleMarkerMove && event.pageX !== undefined) {
          const { x, anchors } = singleCandleMarkerMove;
          const shift = Math.round((event.pageX - x) / this.chart.getBarSpace().bar * this.markerDuration);
          points.forEach((point, index) => { if (anchors[index]) point.timestamp = anchors[index].timestamp + shift; });
        }
        if (resize) {
          // The chart supplies the cumulative drag from pointer-down for both corners.
          // Restore the axes this handle does not control.
          const offset = mode !== 'off' && resize.axes[0] === 2 ? pricePlotOffset(this.chart, event) : undefined;
          const atCursor = offset ? this.chart.convertFromPixel([offset], { paneId }) : undefined;
          const candle = Array.isArray(atCursor) ? atCursor[0] : atCursor;
          for (const [i, point] of points.entries()) {
            if (resize.axes[1] === i) {
              point.value = snapAnchorPrice(this.chart, candle ? { ...candle, value: point.value } : point, mode);
            }
            else point.value = resize.original[i].value;
            if (resize.axes[0] !== i) {
              point.timestamp = resize.original[i].timestamp; point.dataIndex = resize.original[i].dataIndex;
            }
          }
          return;
        }
        const handle = /point_(\d+)$/.exec(event.figure?.key ?? '');
        if (handle) {
          const index = Number(handle[1]);
          const point = points[index];
          if (!point) return;
          const position = isPositionKind(drawing.kind) && points.length === 4;
          if (!position || index !== 3) point.value = snapAnchorPrice(this.chart, point, mode);
          if (position) {
            const [entry, stop, target, end] = points;
            for (const level of [stop, target]) {
              level.timestamp = entry.timestamp;
              level.dataIndex = entry.dataIndex;
            }
            end.value = entry.value;
          }
        } else if (mode !== 'off' && drawing.kind !== 'verticalLine') {
          const first = points[0];
          const snapped = first && snapAnchorPrice(this.chart, first, mode);
          if (snapped !== undefined && first.value !== undefined) {
            const delta = snapped - first.value;
            // A body drag aligns the primary anchor while preserving the shape.
            for (const point of points) if (point.value !== undefined) point.value += delta;
          }
        }
      },
      onClick: () => {
        if (this.touchPosition) return true;
        this.options.onPlotDrawingClick?.();
        if (this.additiveSelection) this.toggleSelection(drawing.id); else this.pick(drawing.id);
        return true;
      },
      onSelected: () => { if (!this.touchPosition && !this.additiveSelection) this.pick(drawing.id); return true; },
      onDeselected: () => {
        if (!this.touchPosition && !this.additiveSelection && this.selectedId === drawing.id) this.pick(undefined);
        return true;
      },
      onDoubleClick: () => {
        if (this.touchPosition) return true;
        const selected = this.saved.get(drawing.id);
        if (selected) {
          this.pick(selected.id);
          if (this.openObject) this.openObject(selected);
          else if (isTextTool(drawing.kind)) void this.edit().catch(error => this.report((error as Error).message));
        }
        return true;
      },
      onRightClick: event => {
        event.preventDefault?.();
        const target = this.saved.get(drawing.id);
        if (target && this.isVisible(target) && event.pageX !== undefined && event.pageY !== undefined) {
          this.onContextHit?.(target, event.pageX-window.scrollX, event.pageY-window.scrollY);
        }
        return true;
      }
    };
  }

  private async saveAnchors(drawing: Drawing, points: OverlayEvent<unknown>['overlay']['points'], fresh: boolean,
    replaceDraft = false): Promise<void> {
    const instrument = this.instrument;
    const version = this.version;
    if (!instrument) return;
    if (fresh) {
      if (this.pending?.id !== drawing.id) return;
      this.pending = undefined;
      if (!isFreehand(drawing.kind) || !this.markerArmed) this.setTool('pointer');
    }
    const original = this.saved.get(drawing.id);
    if (!fresh && (!original || original.locked)) return;
    let anchors: Anchor[] = [];
    readAnchors(this.chart, points).forEach((point, index) => {
      let { timestamp } = point;
      const previous = original?.anchors[index];
      if (!isFreehand(drawing.kind) && previous && timestamp !== previous.timestamp) {
        const coordinates = this.chart.convertToPixel([
          { timestamp: previous.timestamp }, { timestamp }
        ], { paneId });
        if (Array.isArray(coordinates) && coordinates[0]?.x === coordinates[1]?.x) timestamp = previous.timestamp;
      }
      const last = anchors.at(-1);
      if ((!isMultiPointDrawing(drawing.kind) && !isFreehand(drawing.kind)) || last?.timestamp !== timestamp || last.value !== point.value) {
        anchors.push({ timestamp, value: point.value });
      }
    });
    if (isPositionKind(drawing.kind)) {
      try {
        anchors = fresh && (anchors.length === 1 || anchors.length === 2) ? this.positionPlacement(drawing.kind, anchors)
          : normalizePositionAnchors(drawing.kind, anchors, positionSpec(instrument));
      } catch (error) {
        if (fresh) this.chart.removeOverlay({ id: drawing.id });
        else this.clearPreview(drawing.id);
        throw error;
      }
    }
    const required = minimumDrawingAnchors(drawing.kind);
    if (anchors.length < required || anchors.length > DRAWING_ANCHORS[drawing.kind]) {
      if (fresh) this.chart.removeOverlay({ id: drawing.id });
      return;
    }
    let screen=original?.screen;
    if(isScreenNote(drawing.kind)){
      const size=this.chart.getSize(paneId,'main');
      const pixels=this.chart.convertToPixel([...anchors,...(original?.anchors??[])],{paneId});
      const [next,old]=Array.isArray(pixels)?pixels:[pixels];
      if(size?.width&&size.height&&next?.x!=null&&next.y!=null){
        screen=screenPosition(size,{x:next.x,y:next.y},old?.x!=null&&old.y!=null?{x:old.x,y:old.y}:undefined,screen);
      }
    }
    if (!fresh) {
      if (JSON.stringify(anchors) !== JSON.stringify(original?.anchors)) await this.update({ anchors,...(screen?{screen}:{}) }, drawing.id);
      return;
    }
    let text = drawing.text;
    if (isTextTool(drawing.kind)) {
      const draft = { ...drawing, anchors,screen };
      this.chart.overrideOverlay({ id: drawing.id, extendData: {...this.overlayData(draft),selected:true,editing:true} });
      const value = await this.openNote(draft);
      if (version !== this.version) return;
      if (value === null) {
        this.chart.removeOverlay({ id: drawing.id });
        return;
      }
      text = value;
    }
    const completed = { ...drawing, anchors, text, ...(screen?{screen}:{}) };
    const hasOverlay = !replaceDraft || this.chart.createOverlay(this.overlay(completed)) !== null;
    await this.add(completed, hasOverlay);
  }

  private async add(drawing: Drawing, hasOverlay = false): Promise<Drawing | undefined> {
    const instrument = this.instrument;
    const version = this.version;
    const saved = this.saved;
    if (!instrument) return;
    await this.write(async order => {
      const top = [...saved.values()].reduce((layer,item) => Math.max(layer,item.layer ?? 0),0);
      if (top > 0) drawing = { ...drawing, layer:Math.min(Number.MAX_SAFE_INTEGER-1,top+1) };
      try {
        await this.api.saveDrawing(instrument, drawing);
      } catch (error) {
        if (hasOverlay && version === this.version) this.chart.removeOverlay({ id: drawing.id });
        throw error;
      }
      saved.set(drawing.id, drawing);
      this.record(instrument, [{ id: drawing.id, after: drawing }], order);
      if (version !== this.version) return;
      if (hasOverlay) this.chart.overrideOverlay(this.overlay(drawing));
      else this.chart.createOverlay(this.overlay(drawing));
      if (this.drawingsHidden) this.notify();
      else this.pick(drawing.id);
    });
    return version === this.version ? drawing : undefined;
  }
}
