import { storedColorsEqual, type StoredColor } from './color.js';
import { isUnderlineKind, type UnderlineKind } from './underline.js';

/**
 * Run formatting only presentations author (imported from DrawingML). The
 * shared layout and painters honor it; a word-processor document never has it,
 * and its Yorkie codec does not store it.
 */
export interface RunExtras {
  /** Face of East-Asian characters (OOXML `<a:ea>`); absent = `fontFamily`. */
  eaFontFamily?: string;
  /** Face of complex-script characters (`<a:cs>`); absent = `fontFamily`. */
  csFontFamily?: string;
  textEffects?: TextEffects;
  /**
   * The exact underline (`@u`) behind the coarser `underlineStyle`, and its
   * thickness in points (`<a:uLn w>`). Read them with `exactUnderline`.
   */
  underlineKind?: UnderlineKind;
  underlineWidth?: number;
  /**
   * How far above (> 0) or below the baseline a super- or subscript stands, as
   * a share of the font size (`@baseline`). Read it with `scriptShift`; absent =
   * the editor's own shift.
   */
  baselineShift?: number;
  /**
   * Smallest font size, in points, at which letter pairs are kerned (`@kern`; 0
   * = always), or `'none'` for never. Its presence also rules out ligatures,
   * which PowerPoint does not draw. Absent = whatever the font does by default.
   * Read it with `kerningOf`.
   */
  kerning?: number | 'none';
  /** The run's text is computed (`<a:fld>`); `text` is what it last said. */
  field?: TextField;
  /** Followed when the pointer comes over the run (`<a:hlinkMouseOver>`), stored like `href`. */
  hoverHref?: string;
  /** Sounds that play when the run is clicked or the pointer comes over it; the host reads them. */
  hrefSound?: string;
  hoverSound?: string;
}

/** Lengths are in points, like `fontSize`. */
export interface TextEffects {
  /** A line along the glyphs' edges, `width` thick and centred on them. */
  outline?: { color: StoredColor; width: number };
  /** The glyphs fade to nothing from `radius` inside their edges outwards. */
  softEdge?: { radius: number };
  /** Leave the inside of the glyphs unpainted (`<a:noFill>`). */
  hollow?: boolean;
  shadow?: { color: StoredColor; blur: number; dx: number; dy: number };
  glow?: { color: StoredColor; radius: number };
  /** A shadow the surroundings of the glyphs cast onto them. */
  innerShadow?: TextEffects['shadow'];
  /**
   * A mirror image under the text, `distance` below it, as opaque as `opacity`
   * at its edge and faded out after `size` (0..1) of the height.
   */
  reflection?: { opacity: number; size: number; distance: number } & ReflectionCopy;
}

/**
 * How a reflection differs from one straight down, sharp and fading to nothing
 * (`<a:reflection>`). Angles are in radians, clockwise.
 */
export interface ReflectionCopy {
  /** How opaque it is at its far end, and where (0..1) it starts to fade. */
  endOpacity?: number;
  start?: number;
  blur?: number;
  /** The way it is moved, and the way it fades; absent = down. */
  angle?: number;
  fadeAngle?: number;
  /** Absent = 1 and -1, a mirror image. */
  scaleX?: number;
  scaleY?: number;
  skewX?: number;
  skewY?: number;
  /** The point of the box that stays in place; absent = the bottom left. */
  align?: 'tl' | 't' | 'tr' | 'l' | 'ctr' | 'r' | 'bl' | 'b' | 'br';
  /** `false`: straight down the slide, however its object is turned. */
  rotWithShape?: boolean;
}

export interface TextField {
  /** `slidenum`, `datetime1`…`datetime13`, `datetimeFigureOut`. */
  type: string;
  /** BCP 47 tag the value is written in. */
  lang?: string;
}

/** What Clear formatting removes. A field is content, so it stays, like a link. */
export const CLEAR_RUN_EXTRAS = {
  eaFontFamily: undefined,
  csFontFamily: undefined,
  textEffects: undefined,
  underlineKind: undefined,
  underlineWidth: undefined,
  baselineShift: undefined,
} as const;

/**
 * How a run's letter pairs are set: `'pairs'` kerns them and `'none'` does not,
 * both without ligatures; `undefined` leaves the font to do both.
 */
export function kerningOf(style: { kerning?: number | 'none'; fontSize?: number }): 'pairs' | 'none' | undefined {
  const { kerning, fontSize } = style;
  if (kerning === undefined) return undefined;
  return kerning === 'none' || (fontSize ?? 0) < kerning ? 'none' : 'pairs';
}

/** Every key of {@link RunExtras}. */
export const RUN_EXTRAS = [...(Object.keys(CLEAR_RUN_EXTRAS) as Array<keyof typeof CLEAR_RUN_EXTRAS>), 'kerning', 'field', 'hoverHref', 'hrefSound', 'hoverSound'] as const;

/** What takes a link off a run. */
export const NO_LINK = { href: undefined, hoverHref: undefined, hrefSound: undefined, hoverSound: undefined } as const;

/** DrawingML's widest line (`ST_LineWidth`), used to bound every length here. */
const MAX_EFFECT_PT = 20116800 / 12700;
const MAX_NAME = 200;
/** Longer than any address a browser opens. */
const MAX_HREF = 8192;
/** DrawingML does not bound `@baseline`; ten times the font size leaves any slide. */
const MAX_SHIFT = 10;

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

const length = (v: unknown, min = 0): number | undefined =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.max(min, Math.min(MAX_EFFECT_PT, v))
    : undefined;

const share = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : undefined;

const between = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : undefined;

const ALIGNS = new Set<unknown>(['tl', 't', 'tr', 'l', 'ctr', 'r', 'bl', 'b', 'br']);
/** Short of a right angle, where a slant has no end. */
const MAX_SKEW = (85 * Math.PI) / 180;

/** The readable part of a stored {@link ReflectionCopy}, no length over `longest`. */
export function readReflectionCopy(raw: unknown, longest: number): ReflectionCopy {
  const from = record(raw) ?? {};
  const read = {
    endOpacity: share(from.endOpacity),
    start: share(from.start),
    blur: between(from.blur, 0, longest),
    angle: between(from.angle, -100, 100),
    fadeAngle: between(from.fadeAngle, -100, 100),
    scaleX: between(from.scaleX, -10, 10),
    scaleY: between(from.scaleY, -10, 10),
    skewX: between(from.skewX, -MAX_SKEW, MAX_SKEW),
    skewY: between(from.skewY, -MAX_SKEW, MAX_SKEW),
    align: ALIGNS.has(from.align) ? (from.align as ReflectionCopy['align']) : undefined,
    rotWithShape: typeof from.rotWithShape === 'boolean' ? from.rotWithShape : undefined,
  };
  return Object.fromEntries(Object.entries(read).filter(([, v]) => v !== undefined));
}

const color = (v: unknown): StoredColor | undefined =>
  typeof v === 'string' || record(v) ? (v as StoredColor) : undefined;

const name = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' && v.length <= MAX_NAME ? v : undefined;

function normalizeShadow(raw: unknown): TextEffects['shadow'] {
  const from = record(raw);
  const shade = color(from?.color);
  if (!from || !shade) return undefined;
  return {
    color: shade,
    blur: length(from.blur) ?? 0,
    dx: length(from.dx, -MAX_EFFECT_PT) ?? 0,
    dy: length(from.dy, -MAX_EFFECT_PT) ?? 0,
  };
}

function normalizeTextEffects(raw: unknown): TextEffects | undefined {
  const from = record(raw);
  if (!from) return undefined;
  const out: TextEffects = {};
  const outline = record(from.outline);
  const width = length(outline?.width);
  const lineColor = color(outline?.color);
  if (width && lineColor) out.outline = { color: lineColor, width };
  if (from.hollow === true) out.hollow = true;
  const shadow = normalizeShadow(from.shadow);
  if (shadow) out.shadow = shadow;
  const glow = record(from.glow);
  const radius = length(glow?.radius);
  const glowColor = color(glow?.color);
  if (radius && glowColor) out.glow = { color: glowColor, radius };
  const innerShadow = normalizeShadow(from.innerShadow);
  if (innerShadow) out.innerShadow = innerShadow;
  const reflection = record(from.reflection);
  const [opacity, size] = [share(reflection?.opacity), share(reflection?.size)];
  if (opacity && size) {
    out.reflection = {
      opacity, size, distance: length(reflection?.distance) ?? 0,
      ...readReflectionCopy(reflection, MAX_EFFECT_PT),
    };
  }
  const soft = length(record(from.softEdge)?.radius);
  if (soft) out.softEdge = { radius: soft };
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeField(raw: unknown): TextField | undefined {
  const from = record(raw);
  const type = name(from?.type);
  if (!type) return undefined;
  const lang = name(from?.lang);
  return { type, ...(lang && { lang }) };
}

/** The readable {@link RunExtras} of an untrusted run style. */
export function readRunExtras(style: Readonly<Record<string, unknown>>): RunExtras {
  const eaFontFamily = name(style.eaFontFamily);
  const csFontFamily = name(style.csFontFamily);
  const textEffects = normalizeTextEffects(style.textEffects);
  const field = normalizeField(style.field);
  const { underlineKind, baselineShift, kerning } = style;
  const link = (key: 'hoverHref' | 'hrefSound' | 'hoverSound') => {
    const v = style[key];
    return typeof v === 'string' && v && v.length <= MAX_HREF ? { [key]: v } : {};
  };
  const underlineWidth = length(style.underlineWidth);
  const shifted = typeof baselineShift === 'number' && Number.isFinite(baselineShift) && baselineShift !== 0;
  return {
    ...(eaFontFamily && { eaFontFamily }),
    ...(csFontFamily && { csFontFamily }),
    ...(textEffects && { textEffects }),
    ...(isUnderlineKind(underlineKind) && { underlineKind }),
    ...(underlineWidth && { underlineWidth }),
    ...(shifted && { baselineShift: Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, baselineShift)) }),
    ...((kerning === 'none' || (typeof kerning === 'number' && kerning >= 0 && Number.isFinite(kerning))) && { kerning }),
    ...(field && { field }),
    ...link('hoverHref'),
    ...link('hrefSound'),
    ...link('hoverSound'),
  };
}

const KEYS = [
  'eaFontFamily', 'csFontFamily', 'textEffects', 'underlineKind', 'underlineWidth', 'baselineShift', 'kerning', 'field', 'hoverHref',
  'hrefSound', 'hoverSound',
] as const;

/** {@link readRunExtras} in place, dropping what cannot be read. */
export function bandRunExtras(style: Record<string, unknown>): void {
  if (KEYS.every((key) => style[key] === undefined)) return;
  const read = readRunExtras(style);
  for (const key of KEYS) {
    if (read[key] === undefined) delete style[key];
    else style[key] = read[key];
  }
}

export function runExtrasEqual(a: RunExtras, b: RunExtras): boolean {
  return (
    a.eaFontFamily === b.eaFontFamily &&
    a.csFontFamily === b.csFontFamily &&
    a.underlineKind === b.underlineKind &&
    a.underlineWidth === b.underlineWidth &&
    a.baselineShift === b.baselineShift &&
    a.kerning === b.kerning &&
    a.field?.type === b.field?.type &&
    a.field?.lang === b.field?.lang &&
    a.hoverHref === b.hoverHref &&
    a.hrefSound === b.hrefSound &&
    a.hoverSound === b.hoverSound &&
    effectsEqual(a.textEffects, b.textEffects)
  );
}

function effectsEqual(a: TextEffects | undefined, b: TextEffects | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    !!a.hollow === !!b.hollow &&
    a.outline?.width === b.outline?.width &&
    storedColorsEqual(a.outline?.color, b.outline?.color) &&
    shadowsEqual(a.shadow, b.shadow) &&
    shadowsEqual(a.innerShadow, b.innerShadow) &&
    a.softEdge?.radius === b.softEdge?.radius &&
    reflectionsEqual(a.reflection, b.reflection) &&
    a.glow?.radius === b.glow?.radius &&
    storedColorsEqual(a.glow?.color, b.glow?.color)
  );
}

function reflectionsEqual(a: TextEffects['reflection'], b: TextEffects['reflection']): boolean {
  if (!a || !b) return a === b;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof typeof a>;
  return [...keys].every((key) => a[key] === b[key]);
}

function shadowsEqual(a: TextEffects['shadow'], b: TextEffects['shadow']): boolean {
  return (
    a?.blur === b?.blur && a?.dx === b?.dx && a?.dy === b?.dy && storedColorsEqual(a?.color, b?.color)
  );
}
