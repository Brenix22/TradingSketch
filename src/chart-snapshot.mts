import { translate as uiText } from './i18n.ts';
import type { Chart, Crosshair } from 'klinecharts';
import type { ChartAppearance } from './appearance.mts';
import { imageScale, type ExportImage, type ImageAction } from './chart-image.ts';

type Context = CanvasRenderingContext2D;
type Info = { symbol:string; caption:string; appearance:ChartAppearance };

// KLineChart 10.1.1's getConvertPictureUrl copies screen-resolution bitmaps.
// Keep the runtime-only widget adapter here so the live canvas and zoom stay untouched.
type Widget = {
  getContainer(): HTMLElement;
  updateMain(ctx:Context):void;
  updateOverlay(ctx:Context):void;
};
type PaintChart = {
  getDrawPanes(): { getMainWidget():Widget; getYAxisWidgets():Widget[] }[];
  getSeparatorPanes(): Map<unknown,{ getBounding():DOMRectReadOnly }>;
  getChartStore(): {
    getCrosshair():Crosshair;
    setCrosshair(value:Crosshair, options:{notExecuteAction:true;notInvalidate:true}):void;
  };
};

function paintChart(ctx:Context, chart:Chart, base:DOMRect, inspect:(index?:number)=>void, labels:()=>void) {
  const painter = chart as unknown as PaintChart;
  const store = painter.getChartStore();
  const cursor = store.getCrosshair();
  const silent = { notExecuteAction:true, notInvalidate:true } as const;
  try {
    store.setCrosshair({},silent);
    inspect();
    for (const pane of painter.getDrawPanes()) {
      for (const widget of [pane.getMainWidget(),...pane.getYAxisWidgets()]) {
        const rect = widget.getContainer().getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        for (const layer of ['updateMain','updateOverlay'] as const) {
          ctx.save();
          ctx.translate(rect.left-base.left,rect.top-base.top);
          ctx.beginPath();
          ctx.rect(0,0,rect.width,rect.height);
          ctx.clip();
          ctx.beginPath();
          widget[layer](ctx);
          ctx.restore();
        }
      }
    }
    ctx.fillStyle = chart.getStyles().separator.color;
    for (const separator of painter.getSeparatorPanes().values()) {
      const {left,top,width,height} = separator.getBounding();
      ctx.fillRect(left,top,width,height);
    }
    labels();
  } finally {
    store.setCrosshair(cursor,silent);
    inspect(cursor.paneId ? cursor.dataIndex : undefined);
  }
}

// Only chart annotations belong in the file. Toolbars, plot focus and menus
// are separate HTML layers and are deliberately left out.
function paintAnnotations(ctx:Context, root:HTMLElement, base:DOMRect) {
  const selector = '.pane-indicator:not([data-hidden=true]) :is(.pane-indicator-name,.pane-indicator-args,.pane-indicator-value), .study-scale-marks span';
  for (const node of root.querySelectorAll<HTMLElement>(selector)) {
    for (const el of node.children.length ? node.children : [node]) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height || !el.textContent) continue;
      const style = getComputedStyle(el);
      const x = rect.left-base.left, y = rect.top-base.top;
      const inset = parseFloat(style.paddingLeft);
      ctx.fillStyle = style.backgroundColor;
      ctx.fillRect(x,y,rect.width,rect.height);
      ctx.font = style.fontWeight+' '+style.fontSize+' '+style.fontFamily;
      ctx.fillStyle = style.color;
      ctx.textBaseline = 'middle';
      ctx.fillText(el.textContent,x+inset,y+rect.height/2,rect.width-2*inset);
    }
  }
  for (const level of root.querySelectorAll<HTMLElement>('.alert-level:not([hidden])')) {
    const rect = level.getBoundingClientRect();
    if (!rect.width) continue;
    const x = rect.left-base.left, y = rect.top-base.top+rect.height/2;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = getComputedStyle(level).getPropertyValue('--line');
    ctx.setLineDash([4,7]);
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+rect.width,y); ctx.stroke();
    ctx.translate(x+rect.width,y);
    ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(-5,-5); ctx.lineTo(-5,5); ctx.fill();
    ctx.restore();
  }
}

function render(chart:Chart, host:HTMLElement, info:Info, inspect:(index?:number)=>void) {
  const base = host.getBoundingClientRect();
  const root = host.parentElement!;
  const width = Math.round(base.width), height = Math.round(base.height);
  const top = 27, bottom = 46, margin = 10;
  const w = width+2*margin, h = height+top+bottom;
  const scale = imageScale(w,h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(w*scale);
  canvas.height = Math.floor(h*scale);
  const ctx = canvas.getContext('2d',{alpha:false});
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.scale(canvas.width/w,canvas.height/h);
  ctx.fillStyle = '#131313';
  ctx.fillRect(0,0,w,h);
  const settings = info.appearance;
  const time = new Intl.DateTimeFormat('ru-RU',{timeZone:settings.timezone, day:'numeric', month:'short',year:'numeric',
    hour:'2-digit',minute:'2-digit',timeZoneName:'shortOffset'}).format(new Date());
  ctx.fillStyle = '#d1d1d1';
  ctx.font = '12px "Segoe UI"';
  ctx.fillText(info.caption+'  ·  '+time,margin,18,width);
  ctx.font = 'bold 19px "Segoe UI"';
  ctx.fillText('TradingSketch',margin,h-16);
  ctx.translate(margin,top);
  ctx.beginPath(); ctx.rect(0,0,width,height); ctx.clip();
  const gradient = ctx.createLinearGradient(0,0,0,height);
  gradient.addColorStop(0,settings.background);
  gradient.addColorStop(1,settings.backgroundType==='gradient'?settings.backgroundBottom:settings.background);
  ctx.fillStyle = gradient;
  ctx.fillRect(0,0,width,height);
  const watermark = root.querySelector<HTMLElement>('.appearance-watermark:not([hidden])');
  if (watermark?.textContent) {
    const style = getComputedStyle(watermark);
    ctx.save();
    ctx.globalAlpha = Number(style.opacity);
    ctx.fillStyle = style.color;
    ctx.font = style.font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(watermark.textContent,width/2,height/2);
    ctx.restore();
  }
  paintChart(ctx,chart,base,inspect,()=>paintAnnotations(ctx,root,base));
  return canvas;
}

export function mountSnapshot(exportImage:ExportImage, chart:Chart, host:HTMLElement, state:()=>Info|undefined, inspect:(index?:number)=>void) {
  const button = document.querySelector<HTMLButtonElement>('#snapshot')!;
  const menu = document.getElementById('snapshot-menu')!;
  const result = document.getElementById('snapshot-result')!;
  let timer:number|undefined;
  function notify(message:string) {
    clearTimeout(timer);
    result.textContent = message;
    result.hidden = false;
    timer = window.setTimeout(()=>result.hidden=true,4500);
  }
  async function capture(action:ImageAction) {
    if (button.disabled) return;
    menu.hidePopover();
    const info = state();
    if (!info || host.classList.contains('loading') || !chart.getDataList().length || !host.clientWidth || !host.clientHeight) {
      notify(uiText('Нет данных для снимка. Дождитесь загрузки графика.'));
      return;
    }
    button.disabled = true;
    result.hidden = true;
    let canvas:HTMLCanvasElement|undefined;
    try {
      canvas = render(chart,host,info,inspect);
      const blob = await new Promise<Blob|null>(resolve=>canvas!.toBlob(resolve,'image/png'));
      if (!blob) throw new Error('PNG unavailable');
      const path = await exportImage(action, info.symbol, new Uint8Array(await blob.arrayBuffer()));
      notify(action==='copy' ? uiText('Изображение скопировано') : uiText('Снимок сохранён в ')+path);
    } catch (error) {
      console.error(uiText('Ошибка экспорта графика'),error);
      notify(action==='copy' ? uiText('Не удалось скопировать изображение.') : uiText('Не удалось сохранить снимок. Проверьте доступ к папке загрузок и свободное место.'));
    } finally {
      if (canvas) canvas.width = 0;
      button.disabled = false;
    }
  }
  document.getElementById('snapshot-save')!.onclick = ()=>void capture('save');
  document.getElementById('snapshot-copy')!.onclick = ()=>void capture('copy');
  document.addEventListener('keydown', event=>{
    if (event.defaultPrevented || !event.ctrlKey || event.altKey===event.shiftKey || event.code!=='KeyS' ||
        event.isComposing || document.querySelector('dialog[open]') ||
        (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true]'))) return;
    event.preventDefault();
    if (!event.repeat) void capture(event.altKey?'save':'copy');
  });
}
