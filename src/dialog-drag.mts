export function mountDialogDragging(): void {
  const moved = new Set<HTMLDialogElement>();
  function place(dialog: HTMLDialogElement, x: number, y: number) {
    const left = Math.max(4, Math.min(x, innerWidth - dialog.offsetWidth - 4));
    const top = Math.max(4, Math.min(y, innerHeight - dialog.offsetHeight - 4));
    Object.assign(dialog.style, { inset: 'auto', margin: '0', left: left + 'px', top: top + 'px' });
  }

  document.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    const handle = event.target.closest<HTMLElement>('header, h2');
    const dialog = handle?.closest<HTMLDialogElement>('dialog[open]');
    if (!dialog || !handle || event.target.closest('button, input, select, textarea, a, [contenteditable]')) return;
    const rect = dialog.getBoundingClientRect();
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    const pointerId = event.pointerId;
    event.preventDefault();
    handle.setPointerCapture(pointerId);
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      moved.add(dialog);
      place(dialog, next.clientX-x, next.clientY-y);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once:true });
  });

  window.addEventListener('resize', () => {
    for (const dialog of moved) {
      if (dialog.open) place(dialog, dialog.offsetLeft, dialog.offsetTop);
      else {
        Object.assign(dialog.style, {inset:'', margin:'', left:'', top:''});
        moved.delete(dialog);
      }
    }
  });
}
