import { treeScrollSpeed } from './object-tree-order.mts';

// dragover is throttled and can stop while the mouse is still. Track the last
// pointer position while the rows underneath it continue to move.
export function treeDragMotion(panel: HTMLElement, toolbar: HTMLElement,
  highlight: (element: Element | null, y: number) => void) {
  let preview: HTMLElement | undefined;
  let timer = 0, last = 0, remainder = 0;
  let x = 0, y = 0;

  function start(transfer: DataTransfer, rows: HTMLElement[]) {
    const blank = document.createElement('canvas');
    blank.width = blank.height = 1;
    transfer.setDragImage(blank, 0, 0);
    preview = document.createElement('div');
    preview.className = 'tree-drag-preview';
    preview.inert = true;
    preview.hidden = true;
    preview.style.width = panel.clientWidth + 'px';
    for (const row of rows.slice(0, 5)) {
      const line = document.createElement('div');
      if (row.closest('.tree-folder-children')) line.className = 'nested';
      const icon = row.querySelector('.tree-folder-title svg, .object-icon svg');
      if (icon) line.append(icon.cloneNode(true));
      const text = document.createElement('span');
      text.textContent = row.querySelector('.tree-folder-label, .tree-indicator-label, .object-select')?.textContent ?? '';
      line.append(text);
      preview.append(line);
    }
    if (rows.length > 5) {
      const count = document.createElement('div');
      count.textContent = '+ ' + (rows.length - 5);
      preview.append(count);
    }
    document.body.append(preview);
  }

  function leave() {
    window.clearTimeout(timer);
    timer = last = remainder = 0;
    if (preview) preview.hidden = true;
    highlight(null, 0);
  }

  function update(now: number) {
    if (!preview) return;
    const rect = panel.getBoundingClientRect();
    const bar = toolbar.getBoundingClientRect();
    if (x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom) {
      leave();
      return;
    }
    // The symbol heading reappears above the toolbar near scrollTop=0.
    // Keep the edge stationary while that heading slides back into view.
    const speed = treeScrollSpeed(y, rect.top + bar.height, rect.bottom);
    const previous = panel.scrollTop;
    const max = panel.scrollHeight - panel.clientHeight;
    if (speed && (speed > 0 ? previous < max - 1 : previous > 0)) {
      const seconds = last ? Math.max(0, Math.min(50, now - last)) / 1000 : 0;
      const desired = previous + speed * seconds + remainder;
      panel.scrollTop = desired;
      // Preserve sub-pixel deltas at fractional Windows display scales.
      remainder = Math.max(-1, Math.min(1, desired - panel.scrollTop));
      last = now;
      // Electron can suspend animation frames during a native Windows drag.
      if (!timer) timer = window.setTimeout(() => { timer = 0; update(performance.now()); }, 16);
    } else {
      last = remainder = 0;
    }
    highlight(y >= bar.bottom ? document.elementFromPoint(x, y) : null, y);
  }

  function track(left: number, clientY: number) {
    if (!preview) return;
    x = left;
    y = clientY;
    preview.hidden = false;
    preview.style.transform = `translate(${x + 5}px,${y + 3}px)`;
    update(performance.now());
  }

  function stop() {
    leave();
    preview?.remove();
    preview = undefined;
  }
  return { start, track, leave, stop };
}
