import { translate as uiText } from './i18n.ts';
import type { Chart } from 'klinecharts';
import { zoneLabelLayout, zoneTextWidth } from './drawing-tools.ts';
import { DEFAULT_DRAWING_STYLE, type Drawing } from './model.ts';

export function mountZoneTextEditor(chart: Chart, content: HTMLElement, save: (id: string, text: string) => Promise<void>,
  preview: (draft?: { id: string; text: string }) => void, report: (error: unknown) => void) {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'zone-text-trigger';
  trigger.hidden = true;
  const hint = document.createElement('span');
  hint.textContent = uiText('+ Добавить текст');
  hint.setAttribute('aria-hidden','true');
  trigger.append(hint);
  const field = document.createElement('textarea');
  field.className = 'zone-text-input';
  field.wrap = 'off';
  field.hidden = true;
  field.setAttribute('aria-label',uiText('Текст прямоугольника'));
  content.append(trigger, field);

  let selected: Drawing | undefined;
  let editing: { id:string; text:string } | undefined;
  let pointer: { x:number; y:number } | undefined;
  let frame = 0;
  let layout: { label: ReturnType<typeof zoneLabelLayout>; plot: DOMRect } | undefined;

  function render(): void {
    frame = 0;
    layout = undefined;
    const plot = chart.getDom('candle_pane','main')?.getBoundingClientRect();
    const item = selected;
    const points = item && chart.convertToPixel(item.anchors, {paneId:'candle_pane'});
    if (!item || !plot?.height || !Array.isArray(points) || points.length < 2 || points.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y))) {
      trigger.hidden = true;
      return;
    }
    const origin = content.getBoundingClientRect();
    const a = {x:points[0].x!,y:points[0].y!};
    const b = {x:points[1].x!,y:points[1].y!};
    const style = {...DEFAULT_DRAWING_STYLE,...item.style};
    const textVisible = Boolean(item.text && style.labels !== false);
    const labelText = editing ? field.value : textVisible ? item.text : hint.textContent!;
    const size = editing || textVisible ? style.fontSize ?? 12 : Math.min(22,style.fontSize ?? 12);
    const label = zoneLabelLayout(a,b,{width:plot.width,height:plot.height},labelText,{...style,fontSize:size,labels:true});
    layout = { label, plot };
    const { labelX, labelY, spacing, textLeft, textWidth, settings } = label;
    const height = Math.max(1,label.rows.length)*spacing;
    const top = labelY-spacing/2;
    const zoneHovered = pointer &&
      pointer.x>=plot.left+label.x && pointer.x<=plot.left+label.end &&
      pointer.y>=plot.top+label.top && pointer.y<=plot.top+label.bottom;
    const labelHovered = pointer &&
      pointer.x>=plot.left+textLeft-4 && pointer.x<=plot.left+textLeft+textWidth+4 &&
      pointer.y>=plot.top+top && pointer.y<=plot.top+top+height;
    trigger.hidden = Boolean(editing) || !label.fits;
    trigger.dataset.empty = String(!textVisible);
    trigger.dataset.revealed = String(Boolean(zoneHovered || labelHovered));
    const action = item.text ? uiText('Изменить текст прямоугольника') : uiText('Добавить текст');
    trigger.setAttribute('aria-label',action);
    Object.assign(trigger.style, {left:plot.left-origin.left+textLeft-4+'px',top:plot.top-origin.top+top+'px',
      width:textWidth+8+'px',height:height+'px',fontSize:size+'px',lineHeight:spacing+'px'});
    trigger.style.setProperty('--zone-ink',style.stroke);
    if (editing) {
      const start = Math.max(0,label.labelLeft), end = Math.min(plot.width,label.labelRight);
      const roomLeft = Math.max(0,labelX-start), roomRight = Math.max(0,end-labelX);
      const align = settings.align;
      const width = Math.max(1,align==='left' ? roomRight : align==='right' ? roomLeft : 2*Math.min(roomLeft,roomRight));
      const left = labelX-(align==='center' ? width/2 : align==='right' ? width : 0);
      Object.assign(field.style,{left:plot.left-origin.left+left+'px',top:plot.top-origin.top+top+'px',
        width:width+'px',height:height+'px',fontSize:size+'px',lineHeight:spacing+'px',textAlign:align,
        fontStyle:settings.italic ? 'italic' : 'normal', fontWeight:settings.bold ? 'bold' : 'normal', color:style.textColor});
    }
  }

  function schedule(): void {
    if (!frame) frame = requestAnimationFrame(render);
  }

  function finish(commit: boolean, restoreFocus = false): void {
    if (!editing) return;
    const {id,text} = editing;
    editing = undefined;
    const value = field.value.trim();
    field.hidden = true;
    preview();
    render();
    if (restoreFocus) trigger.focus({preventScroll:true});
    if (commit && text !== value) void save(id,value).catch(report);
  }

  trigger.addEventListener('click',event => {
    if (!selected || editing) return;
    const previous = layout;
    const caret = previous && event.detail && selected.style?.labels !== false
      ? textOffset(previous.label, event.clientX-previous.plot.left, event.clientY-previous.plot.top, selected.text.length)
      : selected.text.length;
    editing = {id:selected.id,text:selected.text};
    field.value = selected.text;
    field.hidden = false;
    preview({ id:editing.id, text:field.value });
    render();
    field.focus({preventScroll:true});
    field.setSelectionRange(caret,caret);
  });
  field.addEventListener('input', () => {
    if (!editing) return;
    preview({ id:editing.id, text:field.value });
    schedule();
  });
  field.addEventListener('keydown',event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey)) {
      event.preventDefault();
      finish(event.key === 'Enter',true);
    }
  });
  field.addEventListener('blur',() => finish(true));
  content.addEventListener('pointermove',event => {
    pointer = event.buttons === 0 ? {x:event.clientX,y:event.clientY} : undefined;
    if (selected) schedule();
  },true);
  content.addEventListener('pointerdown',event => {
    if (event.target !== trigger && event.target !== field) pointer = undefined;
  });
  content.addEventListener('wheel',() => { if (selected) schedule(); },{capture:true,passive:true});
  content.addEventListener('pointerleave',() => {
    pointer = undefined;
    if (selected) schedule();
  });
  for (const action of ['onZoom','onScroll','onVisibleRangeChange','onPaneDrag'] as const) {
    chart.subscribeAction(action,() => { if (selected) schedule(); });
  }
  new ResizeObserver(() => { if (selected) schedule(); }).observe(content);
  return (item?: Drawing) => {
    selected = item?.kind==='zone' && !item.locked ? item : undefined;
    if (editing && editing.id !== selected?.id) finish(false);
    schedule();
  };
}

function textOffset(label: ReturnType<typeof zoneLabelLayout>, x: number, y: number, length: number): number {
  if (!length || !label.rows.length) return length;
  const line = Math.max(0,Math.min(label.rows.length-1,Math.round((y-label.labelY)/label.spacing)));
  const row = label.rows[line];
  const width = zoneTextWidth(row,label.size,label.weight);
  const left = label.labelX-(label.settings.align==='center' ? width/2 : label.settings.align==='right' ? width : 0);
  let prefix = '';
  let distance = 0;
  for (const character of row) {
    const next = prefix + character;
    const measured = zoneTextWidth(next,label.size,label.weight);
    if (x-left < (distance+measured)/2) break;
    prefix = next;
    distance = measured;
  }
  return label.rows.slice(0,line).reduce((offset,text) => offset+text.length+1,0) + prefix.length;
}
