import { createBitmap, type Bitmap } from './bitmap';

/**
 * Raster operations ([MS-WMF] 2.1.1.31, [MS-EMF] 2.1.4). One is a truth table over
 * a bit of the brush (P), the picture (S) and what is there (D). For given P and S
 * it is `(D AND keep) XOR flip`, which SVG can say: `multiply` by `keep`, then
 * `difference` with `flip`. That is exact where `keep` and `flip` are black or
 * white, as they nearly always are, and close in between.
 */

export interface Pass {
  color: string;
  blend: string;
}

const channels = (color: string): number[] => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
const hex = (rgb: readonly number[]): string => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Every channel is all or nothing. */
export const isExtreme = (color: string): boolean => channels(color).every((v) => v === 0 || v === 255);

const WHITE = '#ffffff';
const BLACK = '#000000';

/** What paints `color` in the drawing mode `rop` (R2_BLACK = 1 to R2_WHITE = 16). */
export function rop2Passes(rop: number, color: string): Pass[] {
  const table = (rop - 1) & 15;
  if (table === 14) return [{ color, blend: 'screen' }]; // R2_MERGEPEN, closer for grays
  const result = (d: number): number[] =>
    channels(color).map((v) => ((table >> (2 + d)) & 1 ? v : 0) | ((table >> d) & 1 ? 255 - v : 0));
  const flip = result(0);
  const keep = result(1).map((v, i) => v ^ flip[i]);
  if (keep.every((v) => v === 0)) return [{ color: hex(flip), blend: '' }];
  return [
    { color: hex(keep), blend: 'multiply' },
    { color: hex(flip), blend: 'difference' },
  ].filter((pass) => pass.color !== (pass.blend === 'multiply' ? WHITE : BLACK));
}

/** The drawing mode of a ternary operation `code` that is given no picture. */
export function rop2OfRop3(code: number): number {
  return ((code & 3) | ((code >> 2) & 12)) + 1;
}

/** The layers that paint `picture` under the operation `code` with a brush of one color. */
export function applyRop3(picture: Bitmap, code: number, brush: string): Array<{ bitmap: Bitmap; mode: string }> {
  const { width, height, data } = picture;
  const [plain, keep, flip] = [0, 1, 2].map(() => createBitmap(width, height).data);
  const used = [false, false, false];
  const pattern = channels(brush);
  const result = (p: number, s: number, d: number): number => {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      if ((code >> (i * 2 + d)) & 1) v |= (i & 2 ? p : 255 - p) & (i & 1 ? s : 255 - s);
    }
    return v;
  };
  // Worked out once for each value a channel can have.
  const tables = pattern.map((p) => {
    const flips = Uint8Array.from({ length: 256 }, (_, s) => result(p, s, 0));
    return { flips, keeps: flips.map((v, s) => v ^ result(p, s, 1)) };
  });
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue; // masked out
    const k = tables.map(({ keeps }, c) => keeps[data[i + c]]);
    const f = tables.map(({ flips }, c) => flips[data[i + c]]);
    const put = (layer: number, rgb: number[]): void => {
      [plain, keep, flip][layer].set([rgb[0], rgb[1], rgb[2], 255], i);
      used[layer] = true;
    };
    if (!(k[0] | k[1] | k[2])) put(0, f);
    else {
      if ((k[0] & k[1] & k[2]) !== 255) put(1, k);
      if (f[0] | f[1] | f[2]) put(2, f);
    }
  }
  return [
    { bitmap: { width, height, data: plain }, mode: '' },
    { bitmap: { width, height, data: keep }, mode: 'multiply' },
    { bitmap: { width, height, data: flip }, mode: 'difference' },
  ].filter((_, i) => used[i]);
}
