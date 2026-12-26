import type { DrawingKind } from './model.ts';

export const isAttachmentDrawing = (kind: DrawingKind | 'pointer'): kind is 'chartImage' | 'chartPublication' =>
  kind === 'chartImage' || kind === 'chartPublication';

export function publicationUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if (url.protocol==='https:' && url.hostname && !url.username && !url.password && url.href.length <= 2048) return url;
  } catch { /* Invalid user input. */ }
}

export function validAttachment(kind: DrawingKind, value: unknown) {
  if (!isAttachmentDrawing(kind)) return value===undefined;
  if (typeof value !== 'string') return false;
  return kind==='chartImage' ? value.length <= 450000 && /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) :
    Boolean(publicationUrl(value));
}
