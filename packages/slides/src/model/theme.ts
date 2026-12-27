import type { PictureFill } from './picture';

export type ColorScheme = {
  text: string;            // OOXML dk1
  background: string;      // OOXML lt1
  textSecondary: string;   // OOXML dk2
  backgroundAlt: string;   // OOXML lt2
  accent1: string;
  accent2: string;
  accent3: string;
  accent4: string;
  accent5: string;
  accent6: string;
  hyperlink: string;
  visitedHyperlink: string;
};

export type FontScheme = {
  heading: string;
  body: string;
};

export type Theme = {
  id: string;
  name: string;
  colors: ColorScheme;
  fonts: FontScheme;
};

export type ColorRole = keyof ColorScheme;
export type FontRole = keyof FontScheme;

/**
 * Optional `alpha` modifier on a color. Range: `0..1`, with
 * `undefined` ⇒ fully opaque (preserves the pre-alpha behavior — every
 * stored color without this field renders as it did before alpha
 * support landed). Values are clamped to `[0, 1]` at resolve time so
 * out-of-range data from buggy producers can't produce nonsense CSS.
 *
 * OOXML's `<a:alpha val>` is in thousandths (`0..100000`); the
 * importer normalizes to this `0..1` range so the renderer can use the
 * value directly as a CSS alpha multiplier.
 */
/**
 * `lumMod` / `lumOff` modifiers shift the role color in HSL space —
 * `L ← clamp(L * lumMod + lumOff, 0, 1)`. Both stored as 0..1 ratios
 * (the importer normalizes from OOXML thousandths). PowerPoint applies
 * them BEFORE tint/shade in the resolve order. Common pattern in real
 * decks: `<a:schemeClr val="bg1"><a:lumMod val="95000"/>` for a light
 * gray derived from white.
 */
export type ThemeColor =
  | {
      kind: 'role';
      role: ColorRole;
      lumMod?: number;
      lumOff?: number;
      /** Share of white blended in: the complement of OOXML `<a:tint>`. */
      tint?: number;
      /** Share of black blended in: the complement of OOXML `<a:shade>`. */
      shade?: number;
      /**
       * Any other OOXML color transforms, applied after the fields above in
       * the order written: names and raw values, `'tint 67000;satMod 105000'`.
       * One string, because a deck stores thousands of colors and each nested
       * value is a CRDT node. Applied by {@link applyColorTransforms}.
       */
      mods?: string;
      alpha?: number;
    }
  | { kind: 'srgb'; value: string; alpha?: number };

export type ThemeFont =
  | { kind: 'role'; role: FontRole }
  | { kind: 'family'; family: string };

/** One stop of a gradient. `pos` is `0..1` along the gradient axis. */
export type GradientStop = { pos: number; color: ThemeColor };

/**
 * Gradient fill. `type` selects the geometry:
 *  - `linear`: `angle` (radians, cw from +x, `0` = left→right) sets the axis.
 *  - `radial` / `rect`: circles or rectangles growing from `center` (0..1 of
 *    the box, default `{0.5,0.5}`) to the box's farthest corner / its sides.
 *    `size` (0..1 of the box) is what the first stop fills. `angle` is ignored.
 *  - `shape`: like `rect`, but growing as the outline of the painted shape.
 *    Whatever has no outline of its own is a rectangle.
 * Maps to OOXML `<a:lin>` / `<a:path path="circle">` / `"rect"` / `"shape"`.
 */
export type GradientFill = {
  kind: 'gradient';
  type: 'linear' | 'radial' | 'rect' | 'shape';
  angle: number;
  center?: { x: number; y: number };
  size?: { w: number; h: number };
  stops: GradientStop[];
  /**
   * How PowerPoint blends two colors, from end to end or to the middle and
   * back: in linear light along a bell curve (`blendedStops`). Set by the PPTX
   * import. Absent ⇒ evenly in sRGB, as it blends any other gradient.
   */
  blend?: 'bell';
};

/**
 * Two-color OOXML preset pattern ↔ `<a:pattFill>`. `preset` is an
 * `ST_PresetPatternVal` name; see `model/paint.ts` for the bitmaps.
 */
export type PatternFill = {
  kind: 'pattern';
  preset: string;
  fg: ThemeColor;
  bg: ThemeColor;
};

export type Paint = GradientFill | PatternFill | PictureFill;

/**
 * A solid color that may stand for a richer paint. The color itself is the
 * paint's average (for a picture, whose pixels the importer does not decode,
 * the theme's color for it or a neutral gray), so a client that does not know `paint` draws a sensible
 * solid, and replacing the color drops the paint with it. Read `paint` through
 * `readPaint` (`model/paint.ts`) or `readPicture` (`model/picture.ts`), which
 * check what a peer wrote.
 */
export type PaintedColor = ThemeColor & { paint?: Paint };

/** A shape fill: a color, or a linear gradient. */
export type Fill = PaintedColor | GradientFill;

/**
 * Collapse any fill to a single representative `ThemeColor` — the fill
 * itself when solid (without its `paint`), else the gradient's first stop. Used where only a solid
 * is meaningful: the color picker, migration of legacy values, and the
 * shaded faces of 3D-look shapes (which lighten/darken one base color).
 */
export function representativeColor(fill: Fill): ThemeColor {
  if (fill.kind === 'gradient') {
    // Stored by peers, so `stops` may be anything.
    const stop = Array.isArray(fill.stops) ? fill.stops.find((s) => s?.color?.kind) : undefined;
    return stop?.color ?? { kind: 'srgb', value: '#000000' };
  }
  if (!fill.paint) return fill;
  const { paint: _, ...solid } = fill;
  return solid;
}

export function resolveColor(color: ThemeColor, theme: Theme): string {
  let hex: string;
  if (color.kind === 'srgb') {
    // Peers can store anything here, and a missing color would throw below.
    hex = typeof color.value === 'string' ? color.value : '#000000';
  } else {
    let base = theme.colors[color.role] ?? '#000000';
    if (color.lumMod != null || color.lumOff != null) {
      base = applyLumModOff(base, color.lumMod, color.lumOff);
    }
    if (color.tint != null) hex = tintColor(base, color.tint);
    else if (color.shade != null) hex = shadeColor(base, color.shade);
    else hex = base;
    if (color.mods != null) hex = applyColorTransforms(hex, parseColorTransforms(color.mods));
  }
  // Fast path: no alpha or fully opaque ⇒ return the hex verbatim so
  // existing callers (color pickers, CSS values, etc.) keep seeing the
  // same string they did before alpha support landed.
  if (color.alpha == null || color.alpha >= 1) return hex;
  return hexToRgba(hex, color.alpha);
}

export function resolveFont(font: ThemeFont, theme: Theme): string {
  if (font.kind === 'family') return font.family;
  return theme.fonts[font.role];
}

/**
 * Apply a signed luminance delta to an already-resolved CSS color
 * (`#RRGGBB` or `rgba(...)`). `delta > 0` lightens toward white,
 * `delta < 0` darkens toward black, `0` is identity. Used to paint the
 * differently-shaded faces of 3D-look shapes (cube/bevel/ribbon/scroll)
 * from a single base fill. Alpha (in `rgba(...)`) is preserved.
 */
export function applyShade(css: string, delta: number): string {
  if (delta === 0) return css;
  if (css.startsWith('#')) {
    return delta > 0 ? tintColor(css, delta) : shadeColor(css, -delta);
  }
  const m = /^rgba?\(([^)]+)\)/.exec(css);
  if (!m) return css;
  const parts = m[1].split(',').map((s) => s.trim());
  const r = Number(parts[0]);
  const g = Number(parts[1]);
  const b = Number(parts[2]);
  const a = parts[3] === undefined ? 1 : Number(parts[3]);
  // A malformed channel (non-numeric token) would otherwise recompose
  // into `rgba(NaN, ...)`. Bail out and return the input unchanged.
  if (![r, g, b, a].every(Number.isFinite)) return css;
  const f =
    delta > 0
      ? (v: number) => v + (255 - v) * delta
      : (v: number) => v * (1 + delta);
  const cl = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgba(${cl(f(r))}, ${cl(f(g))}, ${cl(f(b))}, ${parts[3] ?? '1'})`;
}

// Helpers — tint blends toward white, shade blends toward black.

export function parseHex(hex: string): [number, number, number] {
  const h = hex.startsWith('#') ? hex.slice(1) : hex;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function toHex(r: number, g: number, b: number): string {
  const c = (v: number) => roundHalfToEven(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

// Round half to even (banker's rounding). Matches IEEE 754 default and
// keeps tint/shade symmetric: tint(0.5) of 255 lands on the even neighbor
// (128), shade(0.5) of 153 lands on the even neighbor (76).
function roundHalfToEven(v: number): number {
  const floor = Math.floor(v);
  const diff = v - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

function tintColor(hex: string, ratio: number): string {
  const [r, g, b] = parseHex(hex);
  return toHex(r + (255 - r) * ratio, g + (255 - g) * ratio, b + (255 - b) * ratio);
}

function shadeColor(hex: string, ratio: number): string {
  const [r, g, b] = parseHex(hex);
  return toHex(r * (1 - ratio), g * (1 - ratio), b * (1 - ratio));
}

/**
 * Shift `hex` in HSL space: `L ← clamp(L * lumMod + lumOff, 0, 1)`.
 * Matches OOXML `<a:lumMod>` / `<a:lumOff>` semantics (per ECMA-376
 * § 20.1.2.3): luminance modulation runs in HSL, not RGB, so the hue
 * and saturation of the role color are preserved. Either operand may
 * be undefined; defaults are `lumMod=1` (identity) and `lumOff=0`.
 */
function applyLumModOff(
  hex: string,
  lumMod: number | undefined,
  lumOff: number | undefined,
): string {
  const [r, g, b] = parseHex(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  const newL = Math.max(0, Math.min(1, l * (lumMod ?? 1) + (lumOff ?? 0)));
  const [nr, ng, nb] = hslToRgb(h, s, newL);
  return toHex(nr, ng, nb);
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return [h, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = l * 255;
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hueToRgb = (t: number): number => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [
    hueToRgb(h + 1 / 3) * 255,
    hueToRgb(h) * 255,
    hueToRgb(h - 1 / 3) * 255,
  ];
}

/** One OOXML color transform and its raw value. */
export type ColorTransform = { name: string; val: number };

export type Rgb = [number, number, number];

const unit = (v: number): number => Math.max(0, Math.min(1, v));

function toLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Linear light `0..1` → an sRGB channel `0..255`. */
export function fromLinear(v: number): number {
  const c = unit(v);
  return 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
}

/** Hue / saturation / luminance, each `0..1`, → `#RRGGBB`. */
export function hslHex(h: number, s: number, l: number): string {
  return toHex(...hslToRgb(h - Math.floor(h), unit(s), unit(l)));
}

const hsl =
  (f: (h: number, s: number, l: number, v: number) => Rgb) =>
  ([r, g, b]: Rgb, val: number): Rgb => {
    const [h, s, l] = f(...rgbToHsl(r, g, b), val / 100_000);
    return hslToRgb(h - Math.floor(h), unit(s), unit(l));
  };
const linear =
  (f: (c: number, v: number) => number) =>
  (rgb: Rgb, val: number): Rgb =>
    rgb.map((c) => fromLinear(f(toLinear(c), unit(val / 100_000)))) as Rgb;

/** One channel in linear light, like `<a:scrgbClr>`'s own values. */
const channel =
  (i: 0 | 1 | 2, f: (c: number, v: number) => number) =>
  (rgb: Rgb, val: number): Rgb =>
    rgb.map((c, j) => (i === j ? fromLinear(f(toLinear(c), val / 100_000)) : c)) as Rgb;

/** Hue values are 60000ths of a degree; {@link hsl} divides by 100 000. */
const TURN = 100_000 / (360 * 60_000);

/**
 * ECMA-376 §20.1.2.3. Hue, saturation and luminance work in HSL. `tint` and
 * `shade` keep that share of the color, in linear light: PowerPoint shows
 * `shade 50000` of `#4472C4` as `#2F528F`. A `Map`, since names come from
 * stored data.
 *
 * `red`, `green` and `blue` are percentages too, taken of linear light like
 * `tint`: the standard does not say which light it means. `gamma` and
 * `invGamma` are the sRGB transfer curve and its inverse, so that Office's
 * `gamma, shade, invGamma` is a plain multiple of the stored channels.
 */
const TRANSFORMS = new Map<string, (rgb: Rgb, val: number) => Rgb>([
  ['tint', linear((c, v) => c * v + 1 - v)],
  ['shade', linear((c, v) => c * v)],
  ['lum', hsl((h, s, _l, v) => [h, s, v])],
  ['lumMod', hsl((h, s, l, v) => [h, s, l * v])],
  ['lumOff', hsl((h, s, l, v) => [h, s, l + v])],
  ['sat', hsl((h, _s, l, v) => [h, v, l])],
  ['satMod', hsl((h, s, l, v) => [h, s * v, l])],
  ['satOff', hsl((h, s, l, v) => [h, s + v, l])],
  ['hue', hsl((_h, s, l, v) => [v * TURN, s, l])],
  ['hueMod', hsl((h, s, l, v) => [h * v, s, l])],
  ['hueOff', hsl((h, s, l, v) => [h + v * TURN, s, l])],
  ['comp', hsl((h, s, l) => [h + 0.5, s, l])],
  ['red', channel(0, (_c, v) => v)],
  ['redMod', channel(0, (c, v) => c * v)],
  ['redOff', channel(0, (c, v) => c + v)],
  ['green', channel(1, (_c, v) => v)],
  ['greenMod', channel(1, (c, v) => c * v)],
  ['greenOff', channel(1, (c, v) => c + v)],
  ['blue', channel(2, (_c, v) => v)],
  ['blueMod', channel(2, (c, v) => c * v)],
  ['blueOff', channel(2, (c, v) => c + v)],
  ['gamma', (rgb) => rgb.map((c) => fromLinear(c / 255)) as Rgb],
  ['invGamma', (rgb) => rgb.map((c) => 255 * toLinear(c)) as Rgb],
  ['inv', (rgb) => rgb.map((c) => 255 - c) as Rgb],
  ['gray', ([r, g, b]) => {
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return [y, y, y];
  }],
]);

/** Transforms written without a `val`. */
export const VALUELESS_TRANSFORMS: ReadonlySet<string> = new Set(['comp', 'inv', 'gray', 'gamma', 'invGamma']);

export function isColorTransform(name: string): boolean {
  return TRANSFORMS.has(name);
}

/** Read `ThemeColor.mods`, dropping whatever is not a known transform. */
export function parseColorTransforms(mods: unknown): ColorTransform[] {
  if (typeof mods !== 'string') return [];
  return mods.split(';').flatMap((part) => {
    const [name, raw] = part.trim().split(/\s+/);
    const val = raw === undefined ? 0 : Number(raw);
    return TRANSFORMS.has(name) && Number.isFinite(val) ? [{ name, val }] : [];
  });
}

/** Apply `transforms` to `#RRGGBB` in order, rounding only at the end. */
export function applyColorTransforms(
  hex: string,
  transforms: readonly ColorTransform[],
): string {
  if (transforms.length === 0) return hex;
  let rgb: Rgb = parseHex(hex);
  if (!rgb.every(Number.isFinite)) return hex;
  for (const { name, val } of transforms) rgb = TRANSFORMS.get(name)?.(rgb, val) ?? rgb;
  return toHex(...rgb);
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
