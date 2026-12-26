import { translate as uiText, localizedMarkup as uiMarkup } from './i18n.ts';
const colors = `ffffff dbdbdb b8b8b8 9c9c9c 808080 636363 464646 222222 111111 000000
f23645 ff9800 ffeb3b 4caf50 089981 00bcd4 2962ff 673ab7 9c27b0 e91e63
fccbcd ffe0b2 fff9c4 c8e6c9 ace5dc b2ebf2 bbd9fb d1c4e9 e1bee7 f8bbd0
faa1a4 ffcc80 fff59d a5d6a7 70ccbd 80deea 90bff9 b39ddb ce93d8 f48fb1
f77c80 ffb74d fff176 81c784 42bda8 4dd0e1 5b9cf6 9575cd ba68c8 f06292
f7525f ffa726 ffee58 66bb6a 22ab94 26c6da 3179f5 7e57c2 ab47bc ec407a
b22833 f57c00 fbc02d 388e3c 056656 0097a7 1848cc 512da8 7b1fa2 c2185b
801922 e65100 f57f17 1b5e20 00332a 006064 0c3299 311b92 4a148c 880e4f`.split(/\s+/).map(hex => '#' + hex);

export function translucent(hex: string, opacity: number): string {
  return hex.length === 9 ? hex : hex + Math.round(opacity * 255 / 100).toString(16).padStart(2,'0');
}

export function setSwatch(input: HTMLInputElement, hex: string, defaultOpacity = 100) {
  input.value = hex.slice(0,7);
  input.dataset.opacity = String(hex.length === 9 ? Math.round(parseInt(hex.slice(7),16) * 100 / 255) : defaultOpacity);
}

export function swatchColor(input: HTMLInputElement, fallback = 100): string {
  const opacity = Number(input.dataset.opacity ?? fallback);
  return opacity === fallback ? input.value : translucent(input.value, opacity);
}

export function mountDrawingPalette() {
  const menu = document.createElement('div');
  menu.id = 'drawing-palette';
  menu.popover = 'auto';
  menu.setAttribute('role','dialog');
  menu.setAttribute('aria-label',uiText('Цвет и прозрачность'));
  menu.innerHTML = uiMarkup('<div class="swatches"></div><label class="custom-color">Свой цвет <input type="text" maxlength="7" placeholder="#RRGGBB" aria-label="Код цвета"></label><label class="alpha">Прозрачность <output></output><input type="range" min="0" max="100" step="1" aria-label="Прозрачность"></label>');
  const grid = menu.querySelector<HTMLElement>('.swatches')!;
  const custom = menu.querySelector<HTMLInputElement>('input[type=text]')!;
  const slider = menu.querySelector<HTMLInputElement>('input[type=range]')!;
  const output = menu.querySelector('output')!;
  let target: HTMLInputElement | null = null;
  function reflect() {
    if (!target) return;
    custom.value = target.value;
    slider.value = target.dataset.opacity ?? '100';
    output.value = slider.value + '%';
    slider.style.setProperty('--ink',target.value);
    slider.style.setProperty('--filled',output.value);
    grid.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed', String(button.value === target!.value)));
  }
  function change(color: string, opacity: string, commit = true) {
    if (!target) return;
    target.value = color; target.dataset.opacity = opacity;
    if (target.id === 'drawing-fill-color') (document.getElementById('object-opacity') as HTMLInputElement).value = opacity;
    target.dispatchEvent(new Event('input', { bubbles:true }));
    if (commit) target.dispatchEvent(new Event('change', { bubbles:true }));
    reflect();
  }
  for (const color of colors) {
    const button = document.createElement('button');
    button.type = 'button'; button.value = color; button.style.backgroundColor = color;
    button.title = color; button.setAttribute('aria-label', uiText('Цвет ') + color);
    button.onclick = () => change(color, slider.value);
    grid.append(button);
  }
  function applyHex() {
    const hex = custom.value.trim().replace(/^#?/, '#');
    if (/^#[\da-f]{6}$/i.test(hex)) change(hex, slider.value);
    else reflect();
  }
  custom.onchange = applyHex;
  custom.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); applyHex(); } };
  slider.oninput = () => change(custom.value, slider.value, false);
  slider.onchange = () => change(custom.value, slider.value);
  menu.addEventListener('keydown', e => e.stopPropagation());
  document.addEventListener('click', event => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'color' || input.disabled) return;
    event.preventDefault();
    if (menu.matches(':popover-open')) menu.hidePopover();
    target = input;
    const fillOpacity = document.getElementById('object-opacity') as HTMLInputElement | null;
    if (target.id === 'drawing-fill-color' && fillOpacity) target.dataset.opacity = fillOpacity.value;
    (input.closest('[popover],dialog') ?? document.body).append(menu);
    reflect(); menu.showPopover();
    const bounds = input.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(innerWidth - menu.offsetWidth - 4,bounds.left)) + 'px';
    menu.style.top = Math.max(4, bounds.bottom + menu.offsetHeight + 6 <= innerHeight ? bounds.bottom + 4 : bounds.top - menu.offsetHeight - 4) + 'px';
    (grid.querySelector<HTMLButtonElement>('[aria-pressed=true]') ?? custom).focus({preventScroll:true});
  }, true);
}
