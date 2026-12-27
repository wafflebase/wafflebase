import { applyShade, representativeColor, resolveColor } from './theme';
import type { Fill, GradientFill, GradientStop, PaintedColor, PatternFill, Theme, ThemeColor } from './theme';

/**
 * Reading the paint a {@link PaintedColor} carries, and the geometry every
 * painter of it shares (canvas, PPTX, the server's SVG preview). No DOM here.
 */

/**
 * OOXML preset patterns (`ST_PresetPatternVal`) as the 8x8 bitmaps Office
 * tiles: one byte per row, high bit left, a set bit is the foreground.
 * A `Map`, because the preset name comes from stored JSON.
 */
const PATTERNS: ReadonlyMap<string, readonly number[]> = new Map(
  Object.entries({
    pct5: '8000000008000000', pct10: '8000080080000800', pct20: '8800220088002200',
    pct25: '8822882288228822', pct30: 'aa44aa11aa44aa11', pct40: 'aa55aa51aa55aa15',
    pct50: 'aa55aa55aa55aa55', pct60: '55bb55ee55bb55ee', pct70: '77dd77dd77dd77dd',
    pct75: '77ffddff77ffddff', pct80: 'effffeffeffffeff', pct90: 'fffffff7ffffff7f',
    horz: 'ff00000000000000', vert: '8080808080808080',
    ltHorz: 'ff000000ff000000', ltVert: '8888888888888888',
    dkHorz: 'ffff0000ffff0000', dkVert: 'cccccccccccccccc',
    narHorz: 'ff00ff00ff00ff00', narVert: 'aaaaaaaaaaaaaaaa',
    dashHorz: 'f00000000f000000', dashVert: '8080808008080808',
    cross: 'ff80808080808080',
    dnDiag: '8040201008040201', upDiag: '0102040810204080',
    ltDnDiag: '8844221188442211', ltUpDiag: '1122448811224488',
    dkDnDiag: 'cc663399cc663399', dkUpDiag: '3366cc993366cc99',
    wdDnDiag: 'c1e070381c0e0783', wdUpDiag: '83070e1c3870e0c1',
    dashDnDiag: '0000884422110000', dashUpDiag: '0000112244880000',
    diagCross: '8142241818244281',
    smCheck: '9966669999666699', lgCheck: 'f0f0f0f00f0f0f0f',
    smGrid: 'ff888888ff888888', lgGrid: 'ff80808080808080', dotGrid: 'aa00800080008000',
    smConfetti: '8008400210012004', lgConfetti: 'b130031bd8c00c8d',
    horzBrick: 'ff808080ff080808', diagBrick: '0102040818244281',
    solidDmnd: '10387cfe7c381000', openDmnd: '8244281028448201', dotDmnd: '8000220008002200',
    plaid: 'aa55aa55f0f0f0f0', sphere: '77898f8f7798f8f8', weave: '8854224588142251',
    divot: '0010081000800180', shingle: '038448300c020101', wave: '001825c0001825c0',
    trellis: 'ff66ff99ff66ff99', zigZag: '8142241881422418',
  }).map(([name, hex]) => [name, hex.match(/../g)!.map((b) => parseInt(b, 16))]),
);

export const PATTERN_PRESETS: readonly string[] = [...PATTERNS.keys()];

/**
 * Side of one pattern pixel in deck px: 1/96 inch on a 13.33 inch wide slide.
 */
export const PATTERN_PIXEL = 1.5;

export function patternBitmap(preset: string): readonly number[] | undefined {
  return PATTERNS.get(preset);
}

/** Share of the pattern the foreground covers. An unknown preset is half. */
export function patternCoverage(preset: string): number {
  const pct = /^pct(\d+)$/.exec(preset);
  if (pct) return Math.min(100, Number(pct[1])) / 100;
  const rows = PATTERNS.get(preset);
  if (!rows) return 0.5;
  return rows.reduce((sum, row) => sum + row.toString(2).replace(/0/g, '').length, 0) / 64;
}

const ROLES: ReadonlySet<unknown> = new Set([
  'text', 'background', 'textSecondary', 'backgroundAlt', 'accent1', 'accent2',
  'accent3', 'accent4', 'accent5', 'accent6', 'hyperlink', 'visitedHyperlink',
]);

/** Far more than any real gradient; bounds what a stored one can cost. */
const MAX_STOPS = 64;

/** Strict, because `addColorStop` throws where `fillStyle` ignores. */
export function isColor(value: unknown): value is ThemeColor {
  const c = value as Record<string, unknown> | null;
  if (!c || typeof c !== 'object') return false;
  const named =
    c.kind === 'srgb'
      ? typeof c.value === 'string' && /^#[0-9a-f]{6}$/i.test(c.value)
      : c.kind === 'role' && ROLES.has(c.role);
  return named && ['lumMod', 'lumOff', 'tint', 'shade', 'alpha'].every((k) => c[k] == null || Number.isFinite(c[k]));
}

/** A paint as stored: any field may be missing or of another type. */
type StoredPaint = { kind?: unknown } & Partial<Omit<GradientFill, 'kind'> & Omit<PatternFill, 'kind'>>;

/**
 * The paint a stored color carries, checked: peers and `PUT .../content` can
 * write anything. `undefined` ⇒ paint the color itself, as older clients do.
 * A picture is read by `readPicture` (`model/picture.ts`) instead.
 */
export function readPaint(color: unknown): GradientFill | PatternFill | undefined {
  const raw = (color as { paint?: StoredPaint | null } | null | undefined)?.paint;
  if (raw?.kind === 'gradient') {
    if (!Array.isArray(raw.stops)) return undefined;
    const stops: GradientStop[] = raw.stops
      .slice(0, MAX_STOPS)
      .filter((s) => Number.isFinite(s?.pos) && isColor(s.color))
      .map((s) => ({ pos: Math.max(0, Math.min(1, s.pos)), color: s.color }));
    if (stops.length < 2) return undefined;
    if (raw.type === 'radial' || raw.type === 'rect' || raw.type === 'shape') {
      return { kind: 'gradient', type: raw.type, angle: 0, ...readFocus(raw), stops };
    }
    const blend = raw.blend === 'bell' ? { blend: raw.blend } : {};
    return { kind: 'gradient', type: 'linear', angle: Number.isFinite(raw.angle) ? raw.angle! : 0, stops, ...blend };
  }
  if (raw?.kind === 'pattern') {
    const { preset, fg, bg } = raw;
    return PATTERNS.has(preset!) && isColor(fg) && isColor(bg)
      ? { kind: 'pattern', preset: preset!, fg, bg }
      : undefined;
  }
  return undefined;
}

/**
 * Whether PowerPoint would blend these along a bell curve: two opaque colors at
 * the ends, or one there and the other exactly in the middle. An odd position,
 * a third color or an opacity makes it blend evenly.
 */
export function isTwoColorGradient({ type, stops }: Pick<GradientFill, 'type' | 'stops'>): boolean {
  const s = [...stops].sort((a, b) => a.pos - b.pos);
  if (type !== 'linear' || s[0]?.pos !== 0 || s[s.length - 1].pos !== 1) return false;
  if (s.some(({ color }) => (color.alpha ?? 1) < 1)) return false;
  return s.length === 2 || (s.length === 3 && s[1].pos === 0.5 && JSON.stringify(s[0].color) === JSON.stringify(s[2].color));
}

/** Stops between two colors of a bell blend: enough that no step shows. */
const BELL_STEPS = 24;
/** The normal distribution up to 0, 1/24, ... of the way from -2 to 2 deviations. */
const BELL: readonly number[] = (() => {
  const sums = [0];
  const FINE = 16;
  for (let i = 0; i < BELL_STEPS * FINE; i++) {
    const z = ((i + 0.5) / (BELL_STEPS * FINE) - 0.5) * 4;
    sums.push(sums[i] + Math.exp((-z * z) / 2));
  }
  return Array.from({ length: BELL_STEPS + 1 }, (_, i) => sums[i * FINE] / sums[sums.length - 1]);
})();

/** The stops to paint `gradient` with evenly in sRGB, which is all a canvas or SVG can. */
export function blendedStops(gradient: GradientFill, theme: Theme): GradientStop[] {
  // Checked again, since the stops may have been edited after the import.
  if (gradient.blend !== 'bell' || !isTwoColorGradient(gradient)) return gradient.stops;
  const stops = [...gradient.stops].sort((a, b) => a.pos - b.pos);
  const light = stops.map(({ color }) => channels(resolveColor(color, theme))?.map(toLinear));
  if (!light.every((c) => c !== undefined)) return gradient.stops;
  return stops.slice(1).flatMap((to, i) =>
    BELL.slice(i ? 1 : 0).map((t, k) => {
      const at = (k + (i ? 1 : 0)) / BELL_STEPS;
      const mixed = light[i]!.map((v, c) => toSrgb(v + (light[i + 1]![c] - v) * t));
      const value = `#${mixed.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      return { pos: stops[i].pos + (to.pos - stops[i].pos) * at, color: { kind: 'srgb', value } as const };
    }),
  );
}

const channels = (css: string): number[] | undefined =>
  /^#[0-9a-f]{6}$/i.test(css) ? [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16) / 255) : undefined;
const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number): number => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));

/**
 * What a fill paints beyond a solid: the gradient it is, or the paint it
 * carries. A plain gradient sits in many fields no migration reads, so it is
 * checked here too, but only for shape: old decks may hold any CSS color.
 * `undefined` ⇒ paint {@link representativeColor}.
 */
export function fillPaint(fill: Fill): GradientFill | PatternFill | undefined {
  if (fill.kind !== 'gradient') return readPaint(fill);
  const { type, angle }: Partial<GradientFill> = fill;
  const stops = (Array.isArray(fill.stops) ? fill.stops : [])
    .slice(0, MAX_STOPS)
    .filter((s) => Number.isFinite(s?.pos) && Boolean(s.color?.kind));
  if (stops.length < 2) return undefined;
  return {
    ...fill,
    type: type === 'radial' || type === 'rect' || type === 'shape' ? type : 'linear',
    angle: Number.isFinite(angle) ? angle! : 0,
    stops,
  };
}

/**
 * `fill` with every color lightened (`shade` > 0) or darkened, opacity kept. A
 * picture is left to its painter; only the color standing in for it changes.
 */
export function shadeFill(fill: Fill | string, shade: number, theme: Theme): Fill | string {
  if (!shade) return fill;
  if (typeof fill === 'string') return applyShade(fill, shade);
  const shaded = (color: ThemeColor): ThemeColor => ({
    kind: 'srgb',
    value: applyShade(resolveColor({ ...color, alpha: undefined }, theme), shade),
    ...(color.alpha == null ? {} : { alpha: color.alpha }),
  });
  const base = shaded(representativeColor(fill));
  const paint = fillPaint(fill);
  if (!paint) return base;
  return {
    ...base,
    paint:
      paint.kind === 'gradient'
        ? { ...paint, stops: paint.stops.map((s) => ({ ...s, color: shaded(s.color) })) }
        : { ...paint, fg: shaded(paint.fg), bg: shaded(paint.bg) },
  };
}

const unit = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;

/** Where a path gradient starts, whatever is stored there. */
function readFocus(g: Partial<Pick<GradientFill, 'center' | 'size'>>): Pick<GradientFill, 'center' | 'size'> {
  const size = { w: unit(g.size?.w, 0), h: unit(g.size?.h, 0) };
  return {
    center: { x: unit(g.center?.x, 0.5), y: unit(g.center?.y, 0.5) },
    ...(size.w || size.h ? { size } : {}),
  };
}

/** The same as OOXML's `fillToRect`: insets from each side, 0..1 of the box. */
export function focusInsets(g: GradientFill): { l: number; t: number; r: number; b: number } {
  const { center, size } = readFocus(g);
  const [w, h] = [(size?.w ?? 0) / 2, (size?.h ?? 0) / 2];
  const { x, y } = center!;
  return {
    l: Math.max(0, x - w),
    t: Math.max(0, y - h),
    r: Math.max(0, 1 - x - w),
    b: Math.max(0, 1 - y - h),
  };
}

/**
 * A radial or rectangular gradient in a box: the rectangle its first stop
 * fills, and for `radial` the circle about its center that reaches the box's
 * farthest corner. Per [MS-OI29500] 2.1.1296 the first stop fills the circle
 * *inscribed* in that rectangle: `inner` is its share of `r`. `undefined` for
 * a box without extent.
 */
export function gradientFocus(g: GradientFill, w: number, h: number, x = 0, y = 0) {
  const { l, t, r: right, b } = focusInsets(g);
  const f = { left: x + l * w, top: y + t * h, right: x + (1 - right) * w, bottom: y + (1 - b) * h };
  const cx = (f.left + f.right) / 2;
  const cy = (f.top + f.bottom) / 2;
  const r = Math.hypot(Math.max(cx - x, x + w - cx), Math.max(cy - y, y + h - cy));
  if (!(r > 1e-6)) return undefined;
  return { ...f, cx, cy, r, inner: Math.min(f.right - f.left, f.bottom - f.top) / 2 / r };
}

/** What kind of path a `shape` gradient is on: see {@link followedGradient}. */
export type GradientPath = 'rect' | 'ellipse' | 'polygon' | 'other';

/**
 * How PowerPoint paints a `shape` gradient, which is not what [MS-OI29500]
 * says: on a line, a geometry of the file's own or one with a hole it is a
 * circle about the middle, whatever `fillToRect` is; an ellipse has it about
 * its middle as well; and elsewhere only the middle of `fillToRect` counts.
 */
export function followedGradient(g: GradientFill, path: GradientPath): GradientFill {
  if (g.type !== 'shape') return g;
  const { size: _, ...point } = g;
  if (path === 'rect' || path === 'polygon') return point;
  const { center: __, ...centred } = point;
  return path === 'ellipse' ? centred : { ...centred, type: 'radial' };
}

/**
 * The copies of an outline that make up a `shape` gradient in a `w × h` box,
 * largest first, each to be painted over the ones before it: `x' = a*x + e`,
 * `y' = d*y + f`. `level` is how far along the stops a copy's color is.
 *
 * ECMA-376 only says that the gradient "follows the shape". Per [MS-OI29500]
 * 2.1.1296 its first stop fills the gradient path *inscribed* in `fillToRect`,
 * which is the outline scaled into that rectangle; in between, the outline's
 * box shrinks steadily from the one to the other, as a `rect` gradient does.
 */
export function outlineLevels(
  g: GradientFill,
  w: number,
  h: number,
  steps: number,
): { level: number; a: number; d: number; e: number; f: number }[] {
  const { l, t, r, b } = focusInsets(g);
  const copy = (s: number, level: number) => ({
    level,
    a: 1 - (l + r) * (1 - s),
    d: 1 - (t + b) * (1 - s),
    e: l * (1 - s) * w,
    f: t * (1 - s) * h,
  });
  const copies = Array.from({ length: steps }, (_, i) => copy((steps - i) / steps, (steps - i - 0.5) / steps));
  const focus = copy(0, 0);
  return focus.a > 1e-6 && focus.d > 1e-6 ? [...copies, focus] : copies;
}

/**
 * Ends of a linear gradient's axis: through the box's center along `angle`,
 * long enough that the corners project onto the ends, as in CSS and
 * PowerPoint. `undefined` when the box has no extent that way.
 */
export function gradientAxis(
  angle: number,
  w: number,
  h: number,
  x = 0,
  y = 0,
): { x1: number; y1: number; x2: number; y2: number } | undefined {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const half = (Math.abs(dx) * w + Math.abs(dy) * h) / 2;
  // `cos(90deg)` is 6e-17, not 0: a flat line must still count as degenerate.
  if (!(half > 1e-6)) return undefined;
  return { x1: cx - dx * half, y1: cy - dy * half, x2: cx + dx * half, y2: cy + dy * half };
}

/**
 * Mirror, then rotate, the gradient a color carries. Connectors bake their
 * frame's flips and rotation into their end points, so the gradient follows.
 */
export function orientPaint<T extends PaintedColor | string>(
  color: T,
  { flipH, flipV, rotation = 0 }: { flipH?: boolean; flipV?: boolean; rotation?: number },
): T {
  const paint = readPaint(color);
  if (paint?.kind !== 'gradient' || (!flipH && !flipV && !rotation)) return color;
  if (paint.type !== 'linear') {
    let { x, y } = paint.center!;
    let { w, h } = paint.size ?? { w: 0, h: 0 };
    if (flipH) x = 1 - x;
    if (flipV) y = 1 - y;
    // The box turns with the line, so only whole quarter turns mean anything.
    for (let q = ((Math.round(rotation / (Math.PI / 2)) % 4) + 4) % 4; q > 0; q--) {
      [x, y, w, h] = [1 - y, x, h, w];
    }
    const turned = { ...paint, center: { x, y }, ...(paint.size ? { size: { w, h } } : {}) };
    return { ...(color as PaintedColor), paint: turned } as T;
  }
  const x = Math.cos(paint.angle) * (flipH ? -1 : 1);
  const y = Math.sin(paint.angle) * (flipV ? -1 : 1);
  const turn = 2 * Math.PI;
  const angle = (((Math.atan2(y, x) + rotation) % turn) + turn) % turn;
  return { ...(color as PaintedColor), paint: { ...paint, angle } } as T;
}
