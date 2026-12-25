const paths = {
  'object-templates': 'M4 5h10v12H4z M8 3h10v12',
  'edit-object': 'M3 6h8m4 0h4M3 14h3m4 0h9 M11 3v6m-5 2v6',
  'object-lock': 'M5 9h12v9H5z M8 9V6a3 3 0 0 1 6 0v3',
  'object-crossing': 'M17 11a7 7 0 1 0-7 7M3 3l-2 3M17 3l3 3M10 6v5l-3 2M16 12v8M12 16h8',
  'delete-drawing': 'M4 6h14 M8 6V4h6v2 M6 8l1 10h8l1-10',
  'object-more': 'M4 10h2m4 0h2m4 0h2'
};

export function mountSelectionBar(bar: HTMLElement) {
  for (const [id, data] of Object.entries(paths)) {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 22 22'); icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(icon.namespaceURI, 'path'); path.setAttribute('d', data);
    icon.append(path); document.getElementById(id)!.append(icon);
  }
  const width = document.getElementById('object-width')!;
  bar.insertBefore(width, document.getElementById('edit-object'));
  width.before(document.getElementById('object-fill-control')!);
  const grip = document.getElementById('object-grip')!;
  let offset: { x: number; y: number } | undefined;
  const move = (x: number, y: number) => {
    const box = bar.offsetParent!.getBoundingClientRect();
    const clamp = (n: number, limit: number) => Math.max(0, Math.min(n, limit));
    bar.style.left = clamp(x - box.left, box.width - bar.offsetWidth) + 'px';
    bar.style.top = clamp(y - box.top, box.height - bar.offsetHeight) + 'px';
    bar.style.right = 'auto';
  };
  grip.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const rect = bar.getBoundingClientRect(); offset = { x: e.clientX - rect.x, y: e.clientY - rect.y };
    grip.setPointerCapture(e.pointerId);
  });
  grip.addEventListener('pointermove', e => { if (offset) move(e.clientX - offset.x, e.clientY - offset.y); });
  grip.addEventListener('lostpointercapture', () => { offset = undefined; });
  grip.addEventListener('keydown', e => {
    if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const rect = bar.getBoundingClientRect();
    move(rect.x + (e.key === 'ArrowLeft' ? -10 : e.key === 'ArrowRight' ? 10 : 0),
      rect.y + (e.key === 'ArrowUp' ? -10 : e.key === 'ArrowDown' ? 10 : 0));
  });
  new ResizeObserver(() => {
    if (bar.hidden || !bar.style.left) return;
    const rect = bar.getBoundingClientRect(); move(rect.x, rect.y);
  }).observe(bar.parentElement!);
}
