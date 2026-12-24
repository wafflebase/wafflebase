import { isColor } from './paint';
import { hslToRgb, resolveColor, rgbToHsl, type PaintedColor, type Theme, type ThemeColor } from './theme';

/**
 * What an imported picture goes through after its recolor, as `<a:blip>` lists
 * it. A client that does not know them draws the picture without.
 */
export type PictureFilter =
  /** `hue` in degrees is added; `sat` and `lum` change by that share of themselves ↔ `<a:hsl>`. */
  | { kind: 'hsl'; hue: number; sat: number; lum: number }
  /** Every pixel in one color, as opaque as it was ↔ `<a:clrRepl>`. */
  | { kind: 'replace'; color: ThemeColor }
  /** A color or paint laid over it ↔ `<a:fillOverlay>`. */
  | { kind: 'overlay'; color: PaintedColor; blend: OverlayBlend }
  /** A paint in place of it, opacity and all ↔ `<a:fill>` in an `<a:alphaMod>`. */
  | { kind: 'fill'; color: PaintedColor }
  /** Out of focus, within its own box; `radius` in deck px ↔ `<a:blur>`. */
  | { kind: 'blur'; radius: number }
  /** Its opacity times what the filters `by` would make of it ↔ `<a:alphaMod>`. */
  | { kind: 'alphaMod'; by: PictureFilter[] }
  /**
   * Its opacity changed: opaque from `value` on and gone below (`cut`), opaque
   * or gone wherever it is neither (`ceil`, `floor`), turned round (`invert`,
   * all in `color` if there is one), `value` everywhere (`set`) or times that
   * (`scale`).
   */
  | { kind: 'alpha'; op: AlphaOp; value?: number; color?: ThemeColor };

export type AlphaOp = 'cut' | 'ceil' | 'floor' | 'invert' | 'set' | 'scale';
export type OverlayBlend = 'over' | 'mult' | 'screen' | 'darken' | 'lighten';

const ALPHA_OPS = new Set<unknown>(['cut', 'ceil', 'floor', 'invert', 'set', 'scale']);
const BLENDS = new Set<unknown>(['over', 'mult', 'screen', 'darken', 'lighten']);
const MAX_FILTERS = 16;
const MAX_NESTED = 4;
/** Longer than any slide, as for the other effects. */
const MAX_BLUR = 2000;

export const isOverlayBlend = (v: unknown): v is OverlayBlend => BLENDS.has(v);

const between = (v: unknown, lo: number, hi: number, absent: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : absent;

/** A color to lay over a picture. A picture in it has no filters itself, which ends the nesting. */
function readOverlay(color: PaintedColor): PaintedColor {
  const { paint } = color;
  return paint?.kind === 'picture' && paint.filters ? { ...color, paint: { ...paint, filters: undefined } } : color;
}

/** The stored filters of a picture, checked. `undefined` ⇒ none. */
export function readPictureFilters(value: unknown, nested = false): PictureFilter[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.slice(0, nested ? MAX_NESTED : MAX_FILTERS).flatMap((raw): PictureFilter[] => {
    const f = raw as Record<string, unknown> | null | undefined;
    const color = isColor(f?.color) ? f.color : undefined;
    switch (f?.kind) {
      case 'hsl':
        return [{ kind: 'hsl', hue: between(f.hue, -360, 360, 0), sat: between(f.sat, -1, 10, 0), lum: between(f.lum, -1, 10, 0) }];
      case 'replace':
        return color ? [{ kind: 'replace', color }] : [];
      case 'overlay':
        return color && isOverlayBlend(f.blend) ? [{ kind: 'overlay', color: readOverlay(color), blend: f.blend }] : [];
      case 'fill':
        return color ? [{ kind: 'fill', color: readOverlay(color) }] : [];
      case 'blur': {
        const radius = between(f.radius, 0, MAX_BLUR, 0);
        return radius ? [{ kind: 'blur', radius }] : [];
      }
      case 'alphaMod': {
        const by = nested ? undefined : readPictureFilters(f.by, true);
        return by ? [{ kind: 'alphaMod', by }] : [];
      }
      case 'alpha':
        return ALPHA_OPS.has(f.op)
          ? [{ kind: 'alpha', op: f.op as AlphaOp, value: between(f.value, 0, 1, 1), ...(color ? { color } : {}) }]
          : [];
      default:
        return [];
    }
  });
  return out.length > 0 ? out : undefined;
}

export type Rgb = readonly [number, number, number];

/** A resolved color without its alpha; black for one that is not a color. */
export function rgbOf(css: string): Rgb {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(css);
  const [r, g, b] = hex
    ? hex.slice(1).map((v) => parseInt(v, 16))
    : (/^rgba?\(([^)]+)\)/.exec(css)?.[1].split(',').map(Number) ?? []);
  return [r, g, b].every((v) => Number.isFinite(v)) ? [r, g, b] : [0, 0, 0];
}

/** A color of a filter as sRGB bytes and an opacity (0..1). */
export function filterColor(color: ThemeColor, theme: Theme): { rgb: Rgb; alpha: number } {
  return { rgb: rgbOf(resolveColor(color, theme)), alpha: between(color.alpha, 0, 1, 1) };
}

const BLEND: Record<OverlayBlend, (below: number, above: number) => number> = {
  over: (_, a) => a,
  mult: (b, a) => (b * a) / 255,
  screen: (b, a) => b + a - (b * a) / 255,
  darken: Math.min,
  lighten: Math.max,
};

/** The standard deviation of a blur, as for the other effects. */
export const blurSigma = (radius: number): number => radius / 2;

/** What {@link filterPixels} needs to know of the bitmap beyond its pixels. */
export type FilterBitmap = {
  w: number;
  h: number;
  /** Its pixels per deck px, across and down. */
  density: { x: number; y: number };
  /** A color with a `paint`, painted over all of it; `undefined` ⇒ the color itself. */
  paint(color: PaintedColor): Uint8ClampedArray | undefined;
};

/** Run RGBA `px` through `filters`. */
export function filterPixels(px: Uint8ClampedArray, filters: readonly PictureFilter[], theme: Theme, bitmap: FilterBitmap): void {
  for (const f of filters) {
    if (f.kind === 'blur') {
      const { w, h, density } = bitmap;
      blurPixels(px, w, h, blurSigma(f.radius) * density.x, blurSigma(f.radius) * density.y);
      continue;
    }
    if (f.kind === 'alphaMod') {
      const other = px.slice();
      filterPixels(other, f.by, theme, bitmap);
      for (let i = 3; i < px.length; i += 4) px[i] = (px[i] * other[i]) / 255;
      continue;
    }
    if (f.kind === 'overlay' || f.kind === 'fill') {
      const paint = f.color.paint && bitmap.paint(f.color);
      const { rgb, alpha } = filterColor(f.color, theme);
      const mix = f.kind === 'overlay' && BLEND[f.blend];
      for (let i = 0; i < px.length; i += 4) {
        const share = paint ? paint[i + 3] / 255 : alpha;
        for (let c = 0; c < 3; c++) {
          const above = paint ? paint[i + c] : rgb[c];
          px[i + c] = mix ? px[i + c] + (mix(px[i + c], above) - px[i + c]) * share : above;
        }
        if (!mix) px[i + 3] = share * 255;
      }
      continue;
    }
    const rgb = 'color' in f && f.color ? filterColor(f.color, theme).rgb : undefined;
    for (let i = 0; i < px.length; i += 4) {
      if (f.kind === 'hsl') {
        const [h, s, l] = rgbToHsl(px[i], px[i + 1], px[i + 2]);
        const turned = h + f.hue / 360;
        const next = hslToRgb(turned - Math.floor(turned), Math.min(1, s * (1 + f.sat)), Math.min(1, l * (1 + f.lum)));
        for (let c = 0; c < 3; c++) px[i + c] = next[c];
      } else {
        if (rgb) for (let c = 0; c < 3; c++) px[i + c] = rgb[c];
        if (f.kind === 'alpha') px[i + 3] = 255 * opacityAfter(f, px[i + 3] / 255);
      }
    }
  }
}

/** The opacity (0..1) an `alpha` filter makes of `a`. */
export function opacityAfter({ op, value = 1 }: Extract<PictureFilter, { kind: 'alpha' }>, a: number): number {
  switch (op) {
    case 'cut': return a >= value ? 1 : 0;
    case 'ceil': return a > 0 ? 1 : 0;
    case 'floor': return a < 1 ? 0 : 1;
    case 'invert': return 1 - a;
    case 'set': return value;
    case 'scale': return a * value;
  }
}

/**
 * Three running means each way, which come close to a Gaussian. Beyond the
 * edge there is nothing, and it does not count: a picture stays opaque there.
 */
function blurPixels(px: Uint8ClampedArray, w: number, h: number, sigmaX: number, sigmaY: number): void {
  // Colors weigh as much as they are opaque.
  const all = new Float32Array(px.length);
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] / 255;
    for (let c = 0; c < 3; c++) all[i + c] = px[i + c] * a;
    all[i + 3] = px[i + 3];
  }
  const line = new Float32Array(Math.max(w, h) + 1);
  const pass = (start: number, step: number, count: number, reach: number) => {
    for (let i = 0; i < count; i++) line[i + 1] = line[i] + all[start + i * step];
    for (let i = 0; i < count; i++) {
      const [from, to] = [Math.max(0, i - reach), Math.min(count, i + reach + 1)];
      all[start + i * step] = (line[to] - line[from]) / (to - from);
    }
  };
  // Three boxes `2 · reach + 1` wide have the variance `reach · (reach + 1)`.
  const reachOf = (sigma: number) => Math.round((Math.sqrt(1 + 4 * sigma * sigma) - 1) / 2);
  const [across, down] = [reachOf(sigmaX), reachOf(sigmaY)];
  for (let n = 0; n < 3; n++) for (let c = 0; c < 4; c++) {
    if (across) for (let r = 0; r < h; r++) pass(4 * r * w + c, 4, w, across);
    if (down) for (let x = 0; x < w; x++) pass(4 * x + c, 4 * w, h, down);
  }
  for (let i = 0; i < px.length; i += 4) {
    const a = all[i + 3] / 255;
    for (let c = 0; c < 3; c++) px[i + c] = a > 0 ? all[i + c] / a : 0;
    px[i + 3] = all[i + 3];
  }
}
