const DEFAULT_DPI = 96;

/**
 * Pixels per inch a PNG or JPEG header states, which is what sizes an
 * `<a:tile>`: at 100% a tile is the picture at its physical size. 96 when the
 * file does not say, as in PowerPoint.
 */
export function imageDpi(b: Uint8Array): { x: number; y: number } {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const dpi = (x: number, y: number, perInch: number) =>
    x > 0 && y > 0 ? { x: x * perInch, y: y * perInch } : { x: DEFAULT_DPI, y: DEFAULT_DPI };
  if (b.length >= 24 && view.getUint32(0) === 0x89504e47) {
    // Chunks: length, type, data, CRC. `pHYs` comes before the pixels.
    for (let o = 8; o + 21 <= b.length; o += 12 + view.getUint32(o)) {
      const type = view.getUint32(o + 4);
      if (type === 0x49444154 /* IDAT */) break;
      if (type !== 0x70485973 /* pHYs */) continue;
      const perMeter = b[o + 16] === 1;
      return perMeter ? dpi(view.getUint32(o + 8), view.getUint32(o + 12), 0.0254) : dpi(0, 0, 1);
    }
  } else if (b.length >= 18 && view.getUint32(0) === 0xffd8ffe0 && view.getUint32(6) === 0x4a464946) {
    // JFIF: after the version, the unit (1 inch, 2 cm) and the densities.
    const perInch = b[13] === 1 ? 1 : b[13] === 2 ? 2.54 : 0;
    return dpi(view.getUint16(14) * perInch, view.getUint16(16) * perInch, 1);
  }
  return dpi(0, 0, 1);
}
