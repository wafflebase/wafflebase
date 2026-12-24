import type { InlineStyle } from './types.js';

/**
 * The underline kinds of DrawingML (`ST_TextUnderlineType`) that are more than
 * a plain single line, with the `underlineStyle` a reader that does not know
 * them falls back to.
 */
const COARSE = {
  sng: 'single', words: 'single', dbl: 'double', heavy: 'heavy',
  dotted: 'dotted', dottedHeavy: 'dotted',
  dash: 'dashed', dashHeavy: 'dashed', dashLong: 'dashed', dashLongHeavy: 'dashed',
  dotDash: 'dashed', dotDashHeavy: 'dashed', dotDotDash: 'dashed', dotDotDashHeavy: 'dashed',
  wavy: 'wavy', wavyHeavy: 'wavy', wavyDbl: 'wavy',
} as const satisfies Record<string, InlineStyle['underlineStyle']>;

export type UnderlineKind = keyof typeof COARSE;
const KINDS: ReadonlySet<unknown> = new Set(Object.keys(COARSE));

export function isUnderlineKind(value: unknown): value is UnderlineKind {
  return KINDS.has(value);
}

export function coarseUnderline(kind: UnderlineKind): NonNullable<InlineStyle['underlineStyle']> {
  return COARSE[kind];
}

/**
 * The kind to draw a run's underline as, or `undefined` for the editor's own
 * lines. A stored kind counts only while `underlineStyle` still agrees with
 * it: a client that does not know kinds may have changed that one since.
 */
export function exactUnderline(style: InlineStyle): UnderlineKind | undefined {
  const { underlineKind: kind, underlineWidth, underlineStyle = 'single' } = style;
  if (isUnderlineKind(kind) && COARSE[kind] === underlineStyle) return kind;
  if (underlineWidth === undefined) return undefined;
  return (Object.keys(COARSE) as UnderlineKind[]).find((k) => COARSE[k] === underlineStyle);
}

/** One stroke of an underline, in px; `y` is down from the baseline. */
export interface UnderlineStroke {
  y: number;
  width: number;
  dash?: number[];
  wave?: { amplitude: number; period: number };
}

/**
 * Where and how thick, in ems. Faces state this themselves (`post` table), which
 * a canvas does not tell: these are Arial's place and Times New Roman's weight.
 */
const UNDERLINE_DROP = 0.106;
const UNDERLINE_WEIGHT = 0.049;

/** The smallest amplitude of a wavy underline, in px. */
const MIN_WAVE_HEIGHT = 0.5;

/** In line widths, as DrawingML's preset line dashes of the same names. */
const DASHES: Array<[prefix: string, dash: number[]]> = [
  ['dotted', [1, 1]],
  ['dashLong', [8, 3]],
  ['dash', [4, 3]],
  ['dotDotDash', [4, 3, 1, 3, 1, 3]],
  ['dotDash', [4, 3, 1, 3]],
];

/**
 * The strokes of an underline for text of `fontPx`; `widthPx` is the line's own
 * width, if stated. "Heavy" is twice the weight. The shape of a wave is
 * ours: ECMA-376 only names it.
 */
export function underlineStrokes(kind: UnderlineKind, fontPx: number, widthPx?: number): UnderlineStroke[] {
  const heavy = /heavy$/i.test(kind) ? 2 : 1;
  const width = widthPx ?? Math.max(1, fontPx * UNDERLINE_WEIGHT) * heavy;
  const y = Math.max(2, fontPx * UNDERLINE_DROP);
  if (kind.startsWith('wavy')) {
    // Waves too fine to see would still take a point each.
    const height = Math.max(MIN_WAVE_HEIGHT, width);
    const wave = { amplitude: height, period: 6 * height };
    const one = { y: y + height / 2, width, wave };
    return kind === 'wavyDbl' ? [one, { ...one, y: one.y + 3 * height }] : [one];
  }
  if (kind === 'dbl') return [{ y, width }, { y: y + 2 * width, width }];
  const dash = DASHES.find(([prefix]) => kind.startsWith(prefix))?.[1];
  return [{ y, width, ...(dash && { dash: dash.map((n) => n * width) }) }];
}

/** Most points of one wave; a longer line gets a coarser one. */
const MAX_WAVE_POINTS = 4000;

/** The corners of a wavy stroke from `x0` to `x1`. It keeps step across runs. */
export function wavePoints(
  x0: number,
  x1: number,
  y: number,
  { amplitude, period }: NonNullable<UnderlineStroke['wave']>,
): Array<{ x: number; y: number }> {
  const count = Math.min(MAX_WAVE_POINTS, Math.max(1, Math.ceil(((x1 - x0) / period) * 8)));
  return Array.from({ length: count + 1 }, (_, i) => {
    const x = x0 + ((x1 - x0) * i) / count;
    return { x, y: y + amplitude * Math.sin((x / period) * 2 * Math.PI) };
  });
}

/**
 * The parts of a run's width its underline spans: all of it, or for `words`
 * what is not a space. `offsets` are the run's `charOffsets`.
 */
export function underlineSpans(
  kind: UnderlineKind,
  text: string,
  width: number,
  offsets: readonly number[] = [],
): Array<[from: number, to: number]> {
  if (kind !== 'words') return [[0, width]];
  if (offsets.length !== text.length) return text.trim() ? [[0, width]] : [];
  return [...text.matchAll(/\S+/g)].map((m) => [
    m.index > 0 ? offsets[m.index - 1] : 0,
    offsets[m.index + m[0].length - 1],
  ]);
}

/** Default super- and subscript shift, in ems of the run's own size, up. */
const SCRIPT_SHIFT = { superscript: 0.4, subscript: -0.2 };

/**
 * How far above the baseline a run stands, in ems of its unshrunk size. A
 * stored `baselineShift` counts only in the direction the run is still set to.
 */
export function scriptShift(style: InlineStyle): number {
  const { baselineShift: shift } = style;
  if (style.superscript === true) return shift !== undefined && shift > 0 ? shift : SCRIPT_SHIFT.superscript;
  if (style.subscript === true) return shift !== undefined && shift < 0 ? shift : SCRIPT_SHIFT.subscript;
  return 0;
}
