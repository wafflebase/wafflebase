import { storedColorsEqual, type StoredColor } from './color.js';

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
  /** The run's text is computed (`<a:fld>`); `text` is what it last said. */
  field?: TextField;
}

/** Lengths are in points, like `fontSize`. */
export interface TextEffects {
  /** A line along the glyphs' edges, `width` thick and centred on them. */
  outline?: { color: StoredColor; width: number };
  /** Leave the inside of the glyphs unpainted (`<a:noFill>`). */
  hollow?: boolean;
  shadow?: { color: StoredColor; blur: number; dx: number; dy: number };
  glow?: { color: StoredColor; radius: number };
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
} as const;

/** DrawingML's widest line (`ST_LineWidth`), used to bound every length here. */
const MAX_EFFECT_PT = 20116800 / 12700;
const MAX_NAME = 200;

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;

const length = (v: unknown, min = 0): number | undefined =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.max(min, Math.min(MAX_EFFECT_PT, v))
    : undefined;

const color = (v: unknown): StoredColor | undefined =>
  typeof v === 'string' || record(v) ? (v as StoredColor) : undefined;

const name = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' && v.length <= MAX_NAME ? v : undefined;

function normalizeTextEffects(raw: unknown): TextEffects | undefined {
  const from = record(raw);
  if (!from) return undefined;
  const out: TextEffects = {};
  const outline = record(from.outline);
  const width = length(outline?.width);
  const lineColor = color(outline?.color);
  if (width && lineColor) out.outline = { color: lineColor, width };
  if (from.hollow === true) out.hollow = true;
  const shadow = record(from.shadow);
  const shadowColor = color(shadow?.color);
  if (shadow && shadowColor) {
    out.shadow = {
      color: shadowColor,
      blur: length(shadow.blur) ?? 0,
      dx: length(shadow.dx, -MAX_EFFECT_PT) ?? 0,
      dy: length(shadow.dy, -MAX_EFFECT_PT) ?? 0,
    };
  }
  const glow = record(from.glow);
  const radius = length(glow?.radius);
  const glowColor = color(glow?.color);
  if (radius && glowColor) out.glow = { color: glowColor, radius };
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
  return {
    ...(eaFontFamily && { eaFontFamily }),
    ...(csFontFamily && { csFontFamily }),
    ...(textEffects && { textEffects }),
    ...(field && { field }),
  };
}

const KEYS = ['eaFontFamily', 'csFontFamily', 'textEffects', 'field'] as const;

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
    a.field?.type === b.field?.type &&
    a.field?.lang === b.field?.lang &&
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
    a.shadow?.blur === b.shadow?.blur &&
    a.shadow?.dx === b.shadow?.dx &&
    a.shadow?.dy === b.shadow?.dy &&
    storedColorsEqual(a.shadow?.color, b.shadow?.color) &&
    a.glow?.radius === b.glow?.radius &&
    storedColorsEqual(a.glow?.color, b.glow?.color)
  );
}
