import { screenPixel } from './screen-note.ts';
import { translate as uiText } from './i18n.ts';
import type { Chart } from 'klinecharts';
import { notePadding, noteTextLayout, noteWrapWidth } from './drawing-tools.ts';
import { noteStyle } from './drawing-settings.ts';
import type { Drawing } from './model.ts';

export function mountChartTextEditor(chart: Chart, host: HTMLElement) {
  const content = host.parentElement!;
  const field = document.createElement('textarea');
  field.id = 'note-input';
  field.className = 'chart-text-editor';
  field.placeholder = uiText('Добавьте текст');
  field.setAttribute('aria-label',uiText('Текст на графике'));
  field.hidden = true;
  content.append(field);

  let draft: { drawing: Drawing; resolve: (value: string | null) => void } | undefined;
  function render(): void {
    if (!draft) return;
    const points = chart.convertToPixel(draft.drawing.anchors, { paneId:'candle_pane' });
    const plot = chart.getDom('candle_pane','main')?.getBoundingClientRect();
    const point = draft.drawing.screen && plot ? screenPixel(plot,draft.drawing.screen) : Array.isArray(points) ? points[0] : points;
    if (!plot || !point || point.x === undefined || point.y === undefined) return;
    const origin = content.getBoundingClientRect();
    const style = draft.drawing.style ?? noteStyle;
    const layout = noteTextLayout(field.value || field.placeholder,style);
    field.wrap = layout.options.wrap ? 'soft' : 'off';
    const width = Math.min(Math.max(24,plot.width-point.x), layout.options.wrap && field.value ? noteWrapWidth + 2*notePadding+2 : layout.width + 3);
    Object.assign(field.style, {
      left:plot.left-origin.left+point.x+'px', top:plot.top-origin.top+point.y+'px',
      width:width+'px', height:layout.height+2+'px', padding:notePadding+'px',
      font:`${layout.weight} ${layout.size}px/${layout.spacing}px sans-serif`, color:style.textColor
    });
  }

  function finish(commit: boolean, keepFocus = false): void {
    if (!draft) return;
    const { resolve } = draft;
    draft = undefined;
    const value = field.value.trim();
    field.hidden = true;
    if (keepFocus) host.focus({preventScroll:true});
    resolve(commit && value ? value : null);
  }

  field.addEventListener('input',render);
  field.addEventListener('blur',() => finish(true));
  field.addEventListener('keydown',event => {
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape' || event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      finish(event.key === 'Enter',true);
    }
  });
  for (const action of ['onZoom','onScroll','onVisibleRangeChange','onPaneDrag'] as const) chart.subscribeAction(action,render);
  new ResizeObserver(render).observe(content);
  return {
    open(drawing: Drawing): Promise<string | null> {
      finish(false);
      return new Promise(resolve => {
        draft = {drawing,resolve};
        field.value = drawing.text;
        field.hidden = false;
        render();
        field.focus({preventScroll:true});
        field.setSelectionRange(field.value.length,field.value.length);
      });
    },
    cancel: () => finish(false)
  };
}
