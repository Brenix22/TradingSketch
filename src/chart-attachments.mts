import { openDialog } from './input-focus.mts';
import { registerFigure, type Chart, type Coordinate, type OverlayFigure } from 'klinecharts';
import { publicationUrl, validAttachment } from './drawing-attachment.ts';
import { wording } from './i18n.ts';

type ImageFigure = { image: HTMLImageElement; x:number; y:number; width:number; height:number };
const imageFigure = 'market-lens-image';
registerFigure<ImageFigure>({
  name:imageFigure,
  draw(ctx,{image,x,y,width,height}) {
    ctx.drawImage(image,x,y,width,height);
  },
  checkEventOn:()=>false
});

const chartImages = new WeakMap<Chart, Map<string, HTMLImageElement>>();
export function attachmentFigure(chart: Chart, source: string, a: Coordinate, b: Coordinate): OverlayFigure | undefined {
  if (!validAttachment('chartImage',source)) return;
  const cached = chartImages.get(chart) ?? new Map<string,HTMLImageElement>();
  chartImages.set(chart,cached);
  let image = cached.get(source);
  if (!image) {
    if (cached.size>=24) cached.delete(cached.keys().next().value!);
    image = new Image();
    cached.set(source,image);
    image.onload = () => { if (chart.getDom()?.isConnected) chart.resize(); };
    image.src = source;
  }
  if (!image.naturalWidth || !image.naturalHeight) return;
  const box = {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)};
  const scale = Math.min(box.width/image.naturalWidth,box.height/image.naturalHeight);
  const width = image.naturalWidth*scale, height = image.naturalHeight*scale;
  const attrs: ImageFigure = {image,x:box.x+(box.width-width)/2,y:box.y+(box.height-height)/2,width,height};
  return {type:imageFigure,attrs,ignoreEvent:true};
}

export async function encodeDrawingImage(file: File): Promise<string> {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>10*1024*1024) {
    throw Error(wording('Выберите PNG, JPEG или WebP размером до 10 МБ.','Choose a PNG, JPEG or WebP under 10 MB.'));
  }
  const bitmap = await createImageBitmap(file);
  try {
    if (!bitmap.width || !bitmap.height) throw Error(wording('Изображение пустое.','The image is empty.'));
    const canvas = document.createElement('canvas');
    const scale = Math.min(1,768/Math.max(bitmap.width,bitmap.height));
    canvas.width = Math.max(1,Math.round(bitmap.width*scale));
    canvas.height = Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const source = canvas.toDataURL('image/webp',.82);
    if (!validAttachment('chartImage',source)) throw Error(wording('Изображение слишком большое.','The image is too large.'));
    return source;
  } finally { bitmap.close(); }
}

export function chooseDrawingImage(): Promise<string | undefined> {
  return new Promise((resolve,reject)=>{
    const input = document.createElement('input');
    input.id = 'chart-image-file';
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.hidden = true;
    document.body.append(input);
    input.oncancel = ()=>{ input.remove(); resolve(undefined); };
    input.onchange = ()=>{
      const file = input.files?.[0];
      input.remove();
      if (file) void encodeDrawingImage(file).then(resolve,reject);
      else resolve(undefined);
    };
    input.click();
  });
}

export function choosePublication(): Promise<string | undefined> {
  const dialog = document.createElement('dialog');
  dialog.className = 'context-name-dialog';
  const form = document.createElement('form');
  const label = document.createElement('label');
  const input = document.createElement('input');
  const footer = document.createElement('footer');
  const cancel = document.createElement('button');
  const submit = document.createElement('button');
  input.type = 'url';
  input.required = true;
  input.maxLength = 2048;
  label.textContent = wording('Адрес публикации','Publication URL');
  label.append(input);
  cancel.type = 'button';
  cancel.textContent = wording('Отмена','Cancel');
  submit.textContent = wording('Добавить ссылку','Add link');
  footer.append(cancel,submit);
  form.append(label,footer);
  dialog.append(form);
  document.body.append(dialog);
  return new Promise(resolve=>{
    let url: string | undefined;
    cancel.onclick = ()=>dialog.close();
    input.oninput = ()=>input.setCustomValidity('');
    form.onsubmit = event=>{
      event.preventDefault();
      url = publicationUrl(input.value)?.href;
      if (url) dialog.close();
      else {
        input.setCustomValidity(wording('Введите ссылку HTTPS.','Enter an HTTPS link.'));
        input.reportValidity();
      }
    };
    dialog.onclose = ()=>{ dialog.remove(); resolve(url); };
    openDialog(dialog);
  });
}
