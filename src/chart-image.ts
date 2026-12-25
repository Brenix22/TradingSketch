export type ImageAction = 'save' | 'copy';
export type ExportImage = (action: ImageAction, symbol: string, png: Uint8Array) => Promise<string>;

// Retain at least native 8K resolution including the caption and margins.
const maxPixels = 36_000_000;
const maxSide = 8192;
export function imageScale(width: number, height: number) {
  if (!(width > 0 && height > 0)) throw new Error('Empty chart');
  return Math.min(3, maxSide / Math.max(width,height), Math.sqrt(maxPixels / (width * height)));
}

export function checkImage(action: unknown, symbol: unknown, png: unknown) {
  if ((action !== 'save' && action !== 'copy') || typeof symbol !== 'string' || symbol.length > 128 ||
      !(png instanceof Uint8Array) || png.length < 45 || png.length > maxPixels * 4 + 1_000_000)
    throw new Error('Invalid chart image');
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const width = view.getUint32(16), height = view.getUint32(20);
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
      view.getUint32(png.length-8) !== 0x49454e44 ||
      !width || !height || width > maxSide || height > maxSide || width * height > maxPixels)
    throw new Error('Invalid PNG');
}
