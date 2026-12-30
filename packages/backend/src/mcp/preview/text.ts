import {
  automaticColor,
  boxedNumber,
  bulletPictureBox,
  computeListCounters,
  drawnPieces,
  exactUnderline,
  isEmptyListItem,
  isMarkerCollapsed,
  listMarkerFont,
  listMarkerText,
  lineTextX,
  listMarkerX,
  markerFontSize,
  normalizeRotation,
  scriptShift,
  tabLeaderText,
  turnedSize,
  underlineSpans,
  underlineStrokes,
  uprightPlacement,
  wavePoints,
} from '@wafflebase/docs';
import { fillOpacity } from './color';
import type {
  Block,
  DocumentLayout,
  ImageData,
  LayoutLine,
  LayoutRun,
  TextEffects,
  UnderlineKind,
} from '@wafflebase/docs';
import type { Box } from './paint';
import { attrs, esc, fontStack, n } from './svg';

/**
 * Laid-out docs text as SVG `<text>`. Layout comes from the docs engine's
 * own `computeLayout` (run with an estimating measurer, since the server has
 * no fonts to measure with); this file only paints the result, mirroring
 * `paintLayout` / `renderRun` / `renderListMarker` in
 * `packages/docs/src/view/paint-layout.ts`.
 */

/** Pixels per point (docs font sizes are stored in points at 96 DPI). */
export const PX_PER_PT = 96 / 72;
const DEFAULT_FONT_PT = 11;
/** Size of `●` in a Latin font over that in the preview's own. */
const LATIN_BULLET_SCALE = 0.6;

export interface TextPaint {
  /** Resolve a stored colour (hex string or `{kind}` object) to `#rrggbb`. */
  color: (stored: unknown) => string | undefined;
  /** The gradient or pattern a stored colour stands for, spanning `box`. */
  fill?: (stored: unknown, box: Box) => string | undefined;
  /** Shared by every text of a scene; without one, effects are not limited. */
  budget?: TextBudget;
  /**
   * A blur filter of `px` standard deviation over a box of this size, or
   * `undefined` when the scene cannot afford it.
   */
  blur?: (px: number, size: { w: number; h: number }) => string | undefined;
  /** Shade `body` inside with an inner shadow and fade its edges, or give its reflection alone. */
  effect?: (
    body: string,
    effect: Pick<TextEffects, 'innerShadow' | 'softEdge' | 'reflection'>,
    box: Box,
  ) => string;
  /** Draw underlines in the style, width and color a run states for its own. */
  ownUnderlines?: boolean;
  /**
   * Keep every run to its laid-out box, for text whose box is then bent:
   * stretched to its width, or a single glyph centered in it.
   */
  place?: 'fit' | 'center';
  /** Colour of a run with no colour of its own. */
  defaultColor: string;
  /** Fills under the text of a docs page, whose default color follows them. */
  fills?: ReadonlyArray<string | undefined>;
  /** Font family of a run with none of its own. */
  defaultFont?: string;
  /** Paint an inline image (box in SVG coordinates); returns markup. */
  image: (
    box: { x: number; y: number; w: number; h: number },
    src: string,
    alt: string | undefined,
  ) => string;
}

/** Same rule as the docs `lineBaselineY`. */
function baselineY(line: LayoutLine, lineY: number, fontPx: number): number {
  if (line.baseline !== undefined) return lineY + line.baseline;
  return lineY + (line.height + (line.maxFontSizePx ?? fontPx) * 0.8) / 2;
}

/** The size a run states, which super- and subscripts are drawn smaller than. */
function ownFontPx(run: LayoutRun): number {
  return (run.inline.style?.fontSize ?? DEFAULT_FONT_PT) * PX_PER_PT;
}

function runFontPx(run: LayoutRun): number {
  const style = run.inline.style ?? {};
  const shrink = style.superscript || style.subscript ? 0.6 : 1;
  return ownFontPx(run) * shrink;
}

/**
 * A line's runs with word-split pieces of one inline joined back together:
 * the layout engine breaks runs at word boundaries, and one `<text>` per
 * inline keeps the markup small and lets the font kern across words. Words the
 * layout gave spacing or a face of their own (`BlockStyle.hangulWidths`) stay
 * apart.
 */
export function lineRuns(line: LayoutLine): LayoutRun[] {
  const out: LayoutRun[] = [];
  for (const run of (line.runs ?? []).map(shown)) {
    const prev = out[out.length - 1];
    if (
      prev &&
      !prev.inline.style?.image &&
      !run.inline.style?.image &&
      !prev.tab &&
      !run.tab &&
      !prev.rtl &&
      !run.rtl &&
      prev.inlineIndex === run.inlineIndex &&
      sameSpacing(prev, run) &&
      Math.abs(run.x - (prev.x + prev.width)) < 0.5
    ) {
      out[out.length - 1] = {
        ...prev,
        text: prev.text + run.text,
        width: run.x + run.width - prev.x,
      };
    } else {
      out.push(run);
    }
  }
  return out;
}

/** A run with the text it shows: a reference to a note shows its number. */
function shown(run: LayoutRun): LayoutRun {
  const { label, ...rest } = run;
  if (label === undefined) return run;
  const charOffsets = new Array<number>(label.length).fill(run.width);
  return { ...rest, text: label, charOffsets };
}

function sameSpacing(a: LayoutRun, b: LayoutRun): boolean {
  const [one, other] = [a.inline.style ?? {}, b.inline.style ?? {}];
  return (
    one.letterSpacing === other.letterSpacing &&
    one.wordSpacing === other.wordSpacing &&
    one.eaFontFamily === other.eaFontFamily
  );
}

function charScaleOf(run: LayoutRun): number {
  return run.inline.style?.charScale ?? 1;
}

export type LineAlign = 'left' | 'center' | 'right' | 'justify' | 'distribute';

/** Runs painted as one `<text>`, and where it is anchored. */
interface Segment {
  runs: LayoutRun[];
  x: number;
  anchor?: 'middle' | 'end';
}

/** Right edge of a run without the space it ends with. */
function inkRight(run: LayoutRun): number {
  const ink = run.text.trimEnd().length;
  const whole =
    ink === run.text.length || run.charOffsets?.length !== run.text.length;
  return run.x + (whole ? run.width : ink > 0 ? run.charOffsets[ink - 1] : 0);
}

/** Letter or word spacing of a run in px, with what the layout added to it. */
function spacingPx(
  run: LayoutRun,
  kind: 'letterSpacing' | 'wordSpacing',
): number {
  const style = run.inline.style ?? {};
  const shrink = style.superscript || style.subscript ? 0.6 : 1;
  return (style[kind] ?? 0) * PX_PER_PT * shrink;
}

/** How the glyphs of a run are coloured, in one of the passes over a line. */
interface Ink {
  paint: TextPaint;
  /** Whether lines through and under the text are drawn as well. */
  face?: boolean;
  /** What a gradient of a run spans. */
  box?: (run: LayoutRun) => Box;
  glyphs: (run: LayoutRun) => Record<string, string | number | undefined>;
}

const NO_INK = { fill: 'none' };

/** The solid color of a run's text. */
function inkOf(run: LayoutRun, paint: TextPaint): string {
  const { color, backgroundColor } = run.inline.style ?? {};
  const { defaultColor, fills } = paint;
  return (
    paint.color(color) ??
    (fills
      ? automaticColor(defaultColor, backgroundColor, ...fills)
      : defaultColor)
  );
}

/** The text itself: its fill, then its outline over that. */
function faceInk(paint: TextPaint, box?: (run: LayoutRun) => Box): Ink {
  return {
    paint,
    face: true,
    box,
    glyphs: (run) => {
      const { color, textEffects } = run.inline.style ?? {};
      const plain = inkOf(run, paint);
      return {
        fill: textEffects?.hollow
          ? 'none'
          : ((box && paint.fill?.(color, box(run))) ?? plain),
        ...outline(run, paint, textEffects?.outline?.color, box?.(run)),
      };
    },
  };
}

function outline(run: LayoutRun, paint: TextPaint, color: unknown, box?: Box) {
  const line = run.inline.style?.textEffects?.outline;
  const stroke =
    line && ((box && paint.fill?.(color, box)) ?? paint.color(color));
  return stroke
    ? {
        stroke,
        'stroke-width': line.width * PX_PER_PT,
        'stroke-linejoin': 'round',
      }
    : {};
}

/**
 * What the glyphs of a run fill, estimated: the server cannot measure them.
 * `baseline` is that of the line; `undefined` for a run without ink.
 */
export function estimatedInk(run: LayoutRun, baseline: number) {
  const style = run.inline.style ?? {};
  if (run.tab || style.image || !run.text.trim()) return undefined;
  const text = style.caps ? run.text.toUpperCase() : run.text;
  const px = runFontPx(run);
  const y = baseline - scriptShift(style) * ownFontPx(run);
  // Shares of the em, about those of Arial and of Hangul and Han faces.
  const wide = /[\u1100-\u11ff\u2e80-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(
    text,
  );
  const top = wide ? 0.85 : /[^\sacegmnopqrsuvwxyz.,]/.test(text) ? 0.72 : 0.53;
  const bottom = /[gjpqyQ,;()[\]{}|]/.test(text) ? 0.21 : wide ? 0.1 : 0.01;
  return {
    left: run.x,
    right: inkRight(run),
    top: y - top * px,
    bottom: y + bottom * px,
  };
}

/**
 * Everything the text of a line is painted as: reflections, glows and shadows
 * under it, then the text, with the runs that have an inner shadow on their own.
 */
function inked(
  runs: LayoutRun[],
  y: number,
  lineX: number,
  paint: TextPaint,
  face: Ink,
  draw: (ink: Ink) => string,
): string {
  const { effect } = paint;
  if (!runs.some(effectsOf)) return draw(face);
  const only = (own: Set<LayoutRun>, ink: Ink): Ink => ({
    ...ink,
    glyphs: (run) => (own.has(run) ? ink.glyphs(run) : NO_INK),
  });
  const under: string[] = [];
  const over: string[] = [];
  const alone = new Set<LayoutRun>();
  if (effect) {
    for (const own of sharing(runs, 'reflection')) {
      const box = inkBox(own, lineX, y);
      const copy = box && copyOf(paint, () => draw(only(own, face)));
      if (!box || copy === undefined) continue;
      const { reflection } = effectsOf([...own][0])!;
      under.push(effect(copy, { reflection }, box));
    }
  }
  under.push(
    ...glowsAndShadows(runs, paint, (own, ink) => draw(only(own, ink))),
  );
  if (effect) {
    for (const own of sharing(runs, 'innerShadow', 'softEdge')) {
      const box = inkBox(own, lineX, y);
      const copy = box && copyOf(paint, () => draw(only(own, face)));
      if (!box || copy === undefined) continue;
      const { innerShadow, softEdge } = effectsOf([...own][0])!;
      over.push(effect(copy, { innerShadow, softEdge }, box));
      own.forEach((run) => alone.add(run));
    }
  }
  const rest = new Set(runs.filter((run) => !alone.has(run)));
  const plain = rest.size > 0 ? draw(alone.size ? only(rest, face) : face) : '';
  return under.join('') + plain + over.join('');
}

const effectsOf = (run: LayoutRun): TextEffects | undefined =>
  run.inline.style?.textEffects;

/** The runs that have one of some effects, in one set for each distinct value of them. */
function sharing(
  runs: LayoutRun[],
  ...names: Array<keyof TextEffects>
): Set<LayoutRun>[] {
  const sets = new Map<string, Set<LayoutRun>>();
  for (const run of runs) {
    const values = names.map((name) => effectsOf(run)?.[name]);
    if (!values.some(Boolean)) continue;
    const key = JSON.stringify(values);
    const set = sets.get(key);
    if (set) set.add(run);
    else sets.set(key, new Set([run]));
  }
  return [...sets.values()];
}

/**
 * What the effects of a scene's text may still take. Each is a copy of its
 * line, for the runs to flow to the same place, and work for the rasterizer.
 */
export interface TextBudget {
  copies: number;
  /** Characters of markup. The copy that uses them up is still drawn. */
  markup: number;
}

/**
 * resvg takes 0.7 ms for each run of text it draws with Pretendard alone, and
 * 15 ms on a Mac with its many fonts. This much markup is some 800 runs.
 */
export function newTextBudget(): TextBudget {
  return { copies: 100, markup: 150_000 };
}

/** One more copy of a line, or `undefined` when the scene has had enough. */
function copyOf({ budget }: TextPaint, draw: () => string): string | undefined {
  if (!budget) return draw();
  if (budget.copies <= 0 || budget.markup <= 0) return undefined;
  const copy = draw();
  budget.copies -= 1;
  budget.markup -= copy.length;
  return copy;
}

/** The box around the ink of some runs of a line. */
function inkBox(
  runs: Set<LayoutRun>,
  lineX: number,
  y: number,
): Box | undefined {
  const inks = [...runs]
    .map((run) => estimatedInk(run, y))
    .filter((ink) => ink !== undefined);
  if (inks.length === 0) return undefined;
  const left = Math.min(...inks.map((ink) => ink.left));
  const top = Math.min(...inks.map((ink) => ink.top));
  return {
    x: lineX + left,
    y: top,
    w: Math.max(...inks.map((ink) => ink.right)) - left,
    h: Math.max(...inks.map((ink) => ink.bottom)) - top,
  };
}

/** The underline to draw for a run rather than leave to `text-decoration`. */
function underlineOf(
  run: LayoutRun,
  paint: TextPaint,
): UnderlineKind | undefined {
  const style = run.inline.style ?? {};
  if (!paint.ownUnderlines || !style.underline) return undefined;
  const exact = exactUnderline(style);
  if (exact) return exact;
  const { underlineStyle, underlineColor, underlineWidth } = style;
  // Any width tells the kind that goes with a style alone.
  return underlineColor || (underlineStyle ?? 'single') !== 'single'
    ? exactUnderline({ ...style, underlineWidth: underlineWidth ?? 1 })
    : undefined;
}

/** The underline of a run at `x` whose line has its baseline at `y`. */
function underlineMarkup(
  run: LayoutRun,
  kind: UnderlineKind,
  x: number,
  y: number,
  ink: Ink,
): string {
  const style = run.inline.style ?? {};
  const glyphs = ink.glyphs(run);
  if (!ink.face || glyphs === NO_INK) return '';
  const stroke =
    (ink.box && ink.paint.fill?.(style.underlineColor, ink.box(run))) ??
    ink.paint.color(style.underlineColor) ??
    inkOf(run, ink.paint);
  const base = y - scriptShift(style) * ownFontPx(run);
  const width = style.underlineWidth && style.underlineWidth * PX_PER_PT;
  const offsets = run.rtl ? undefined : run.charOffsets;
  const spans = underlineSpans(kind, run.text, run.width, offsets);
  return underlineStrokes(kind, runFontPx(run), width)
    .map((line) => {
      const d = spans.map(([from, to]) =>
        line.wave
          ? `M${wavePoints(x + from, x + to, base + line.y, line.wave)
              .map((p) => `${n(p.x)} ${n(p.y)}`)
              .join('L')}`
          : `M${n(x + from)} ${n(base + line.y)}H${n(x + to)}`,
      );
      return `<path ${attrs({
        d: d.join(''),
        fill: 'none',
        stroke,
        'stroke-width': line.width,
        'stroke-dasharray': line.dash?.map(n).join(' '),
        // Dashes keep step from one word to the next.
        'stroke-dashoffset': line.dash && x + (spans[0]?.[0] ?? 0),
      })}/>`;
    })
    .join('');
}

/** Whether a run holds a number to draw in a circle or square (`boxedNumber`). */
const hasBox = (run: LayoutRun) =>
  /[\u20DD\u20DE]/.test(run.text) &&
  !!drawnPieces(run.text, run.inline.style ?? {})?.some((p) => p.boxed);

/** A number in a circle or square at `x`, on a line whose baseline is at `lineY`. */
function boxMarkup(
  run: LayoutRun,
  { boxed: digits = '', circled }: { boxed?: string; circled?: boolean },
  x: number,
  lineY: number,
  ink: Ink,
): string {
  const box = boxedNumber(digits, circled);
  const em = runFontPx(run);
  // Letter spacing comes after the square.
  const width = em * charScaleOf(run);
  const style = run.inline.style ?? {};
  // The square is no text, so the shift of a script is ours to do, for both.
  const y = lineY - scriptShift(style) * ownFontPx(run);
  const glyphs = ink.glyphs(run);
  const middleX = x + width / 2;
  const scale = charScaleOf(run);
  // The line of a square is filled where the digits are, also in a glow.
  const cast = glyphs.fill === 'none' ? glyphs.stroke : glyphs.fill;
  const square =
    glyphs !== NO_INK
      ? `<${circled ? 'ellipse' : 'rect'} ${attrs({
          ...(circled
            ? {
                cx: x + width * (box.left + box.side / 2),
                cy: y - em * (box.bottom + box.side / 2),
                rx: (width * box.side) / 2,
                ry: (em * box.side) / 2,
              }
            : {
                x: x + width * box.left,
                y: y - em * (box.bottom + box.side),
                width: width * box.side,
                height: em * box.side,
              }),
          fill: 'none',
          stroke: ink.face ? inkOf(run, ink.paint) : cast,
          'stroke-width':
            em * box.line +
            (ink.face ? 0 : Number(glyphs['stroke-width'] ?? 0)),
        })}/>`
      : '';
  const middle = {
    x: middleX,
    y: y - em * box.rise,
    // Only as wide as the characters around them, not as low.
    transform:
      scale === 1
        ? undefined
        : `translate(${middleX * (1 - scale)} 0) scale(${scale} 1)`,
    'text-anchor': 'middle',
  };
  return `${square}<text ${attrs(middle)}>${pieceTspan(run, digits, box.scale, ink, false, 0, undefined, undefined, false)}</text>`;
}

/** A run on its own, kept to its laid-out box; see {@link TextPaint.place}. */
function placedRun(run: LayoutRun, lineX: number, y: number, ink: Ink): string {
  if (run.tab || run.inline.style?.image || run.text === '\n') return '';
  const x = lineX + run.x;
  const kind = underlineOf(run, ink.paint);
  const line = kind ? underlineMarkup(run, kind, x, y, ink) : '';
  if (!run.text || !(run.width > 0)) return line;
  if (ink.paint.place === 'center' && !hasBox(run)) {
    const middle = { x: x + run.width / 2, y, 'text-anchor': 'middle' };
    return `<text ${attrs(middle)} xml:space="preserve">${tspan(run, run.text, ink, false)}</text>${line}`;
  }
  // Rasterizers stretch only the first piece of a text right.
  const pieces = drawnPieces(run.text, run.inline.style ?? {}) ?? [
    {
      text: run.text,
      start: 0,
      scale: 1,
      family: undefined,
      boxed: undefined,
      circled: undefined,
    },
  ];
  const from = (i: number) =>
    i < pieces.length
      ? (run.charOffsets?.[pieces[i].start - 1] ?? 0)
      : run.width;
  const text = pieces.map((p, i) => {
    const width = from(i + 1) - from(i);
    if (p.boxed) return boxMarkup(run, p, x + from(i), y, ink);
    const span = pieceTspan(
      run,
      p.text,
      p.scale,
      ink,
      false,
      0,
      p.family,
      width,
    );
    return `<text ${attrs({ x: x + from(i), y })} xml:space="preserve">${span}</text>`;
  });
  return text.join('') + line;
}

/**
 * A blurred copy of a line's text per distinct glow and shadow. The runs
 * without that effect stay in the copy, unpainted, so that the ones with it
 * flow to the same place.
 */
function glowsAndShadows(
  runs: LayoutRun[],
  paint: TextPaint,
  draw: (own: Set<LayoutRun>, ink: Ink) => string,
): string[] {
  const out: string[] = [];
  const last = runs[runs.length - 1];
  const size = {
    w: last.x + last.width - runs[0].x,
    h: Math.max(...runs.map(runFontPx)),
  };
  const add = (
    own: Set<LayoutRun>,
    glyphs: Ink['glyphs'],
    blur: number,
    transform?: string,
  ) => {
    const copy = copyOf(paint, () => draw(own, { paint, glyphs }));
    if (copy === undefined) return;
    const filter = blur > 0 ? paint.blur?.(blur, size) : undefined;
    // Not sharp instead: that would hide what is behind the text.
    if (blur > 0 && paint.blur && !filter) return;
    out.push(`<g ${attrs({ transform, filter })}>${copy}</g>`);
  };
  for (const own of sharing(runs, 'glow')) {
    const { glow } = effectsOf([...own][0])!;
    const color = paint.color(glow!.color);
    if (!color) continue;
    const px = glow!.radius * PX_PER_PT;
    const ink = {
      fill: color,
      stroke: color,
      'stroke-width': px,
      'stroke-linejoin': 'round',
    };
    // A canvas `shadowBlur` is twice the standard deviation.
    add(own, () => ink, px / 2);
  }
  for (const own of sharing(runs, 'shadow')) {
    const { shadow } = effectsOf([...own][0])!;
    const { color, blur, dx, dy } = shadow!;
    const cast = paint.color(color);
    if (!cast) continue;
    add(
      own,
      (run) => ({
        fill: effectsOf(run)?.hollow ? 'none' : cast,
        ...outline(run, paint, color),
      }),
      (blur * PX_PER_PT) / 2,
      `translate(${dx * PX_PER_PT} ${dy * PX_PER_PT})`,
    );
  }
  return out;
}

/**
 * The words of a stretched line. The first and the last keep to the edges of
 * the line whatever the real font makes of their width; the ones between are
 * centred on their laid-out boxes. The words of a distributed line touch, so
 * those are told by their spaces.
 */
function spreadWords(segments: LayoutRun[][], distributed: boolean): Segment[] {
  return segments.flatMap((seg) => {
    const words: LayoutRun[][] = [];
    for (const run of seg) {
      const word = words[words.length - 1];
      const prev = word?.[word.length - 1];
      const starts =
        !prev ||
        (distributed
          ? /\s$/.test(prev.text)
          : run.x - (prev.x + prev.width) >= 0.01);
      if (starts) words.push([run]);
      else word.push(run);
    }
    const inked = words.filter((word) => word.some((r) => r.text.trim()));
    return inked.map((runs, i): Segment => {
      const left = runs[0].x;
      if (i === 0) return { runs, x: left };
      const right = inkRight(runs.filter((r) => r.text.trim()).pop()!);
      return i === inked.length - 1
        ? { runs, x: right, anchor: 'end' }
        : { runs, x: (left + right) / 2, anchor: 'middle' };
    });
  });
}

/**
 * `spaced`: apply the run's letter and word spacing, divided by this scale,
 * that of the `<text>` around it. `approximateScale`: give the run about its `charScale`d width on its own,
 * by a smaller size when narrowed and by letter spacing when widened (a
 * larger size would grow into the lines around it).
 */
function tspan(
  run: LayoutRun,
  text: string,
  ink: Ink,
  approximateScale: boolean,
  spaced = 0,
): string {
  // Capitals change the drawn text, and small ones its size.
  const pieces = drawnPieces(text, run.inline.style ?? {});
  if (!pieces) return pieceTspan(run, text, 1, ink, approximateScale, spaced);
  return pieces
    .map((p) =>
      pieceTspan(run, p.text, p.scale, ink, approximateScale, spaced, p.family),
    )
    .join('');
}

function pieceTspan(
  run: LayoutRun,
  text: string,
  pieceScale: number,
  { paint, glyphs }: Ink,
  approximateScale: boolean,
  spaced = 0,
  family?: string,
  /** Stretch the piece to this width. */
  width?: number,
  /** Raise or lower a super- or subscript; not where the caller did. */
  shifted = true,
): string {
  const style = run.inline.style ?? {};
  const scale = approximateScale ? charScaleOf(run) : 1;
  const fontPx = runFontPx(run);
  // Half an em is about an average glyph's advance.
  const widen = scale > 1 ? (scale - 1) * fontPx * 0.5 : 0;
  const spacing = (kind: 'letterSpacing' | 'wordSpacing') =>
    spaced ? spacingPx(run, kind) / spaced : 0;
  const decoration = [
    !run.vertical && (style.underline || style.href) && !underlineOf(run, paint)
      ? 'underline'
      : '',
    !run.vertical && style.strikethrough ? 'line-through' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `<tspan ${attrs({
    'font-size': fontPx * pieceScale * Math.min(scale, 1),
    'letter-spacing': widen + spacing('letterSpacing') || undefined,
    'word-spacing': spacing('wordSpacing') || undefined,
    textLength: width,
    lengthAdjust: width && 'spacingAndGlyphs',
    'font-family': fontStack(family ?? style.fontFamily ?? paint.defaultFont),
    'font-weight': style.bold ? 700 : undefined,
    'font-style': style.italic ? 'italic' : undefined,
    'text-decoration': decoration || undefined,
    'baseline-shift': !shifted
      ? undefined
      : style.baselineShift !== undefined
        ? scriptShift(style) * ownFontPx(run)
        : style.superscript
          ? 'super'
          : style.subscript
            ? 'sub'
            : undefined,
    ...glyphs(run),
  })}>${esc(text)}</tspan>`;
}

/**
 * One laid-out line at origin (`lineX`, `lineY`).
 *
 * Line *breaks* come from the layout (estimated glyph widths), but the runs
 * of a line are emitted as consecutive `<tspan>`s of one `<text>` with no
 * per-run x, so the rasterizer flows them with the real font's metrics.
 * Placing each run at its estimated x instead leaves gaps (or overlaps)
 * wherever the estimate and the font disagree — at every style change.
 * Only the segment start is positioned: the first run's x for left-aligned
 * text, the estimated centre or right edge (with a matching `text-anchor`)
 * for centred or right-aligned text. Inline images split a line into
 * segments and keep their laid-out boxes. A justified line is split at its
 * widened gaps, a distributed one between
 * its words, which take the layout's letter spacing.
 *
 * `charScale` narrows a whole `<text>` by a transform. SVG cannot do that to
 * part of one, and splitting it would bring back the gaps and overlaps above,
 * so in a line of mixed scales `tspan` approximates the width instead.
 */
export function paintLine(
  line: LayoutLine,
  lineX: number,
  lineY: number,
  paint: TextPaint,
  align: LineAlign = 'left',
): string {
  return (
    lineHighlights(line, lineX, lineY, paint) +
    lineContent(line, lineX, lineY, paint, align)
  );
}

/** A line's highlights, at their estimated boxes (the flowed text may shift a little). */
function lineHighlights(
  line: LayoutLine,
  lineX: number,
  lineY: number,
  paint: TextPaint,
): string {
  const out: string[] = [];
  for (const run of lineRuns(line)) {
    const bg = run.inline.style?.image
      ? undefined
      : paint.color(run.inline.style?.backgroundColor);
    if (bg && run.text.trim()) {
      const opacity = fillOpacity(run.inline.style?.backgroundColor);
      out.push(
        `<rect ${attrs({ x: lineX + run.x, y: lineY, width: run.width, height: line.height, fill: bg, 'fill-opacity': opacity })}/>`,
      );
    }
  }
  return out.join('');
}

/** A picture of a document in the box it takes, turned in it like `drawCropped`. */
export function docsImage(
  box: Box,
  image: ImageData,
  paint: Pick<TextPaint, 'image'>,
): string {
  const { src, alt } = image;
  const degrees = normalizeRotation(image.rotation);
  if (degrees === undefined) return paint.image(box, src, alt);
  // The proportions of the source are unknown here.
  const own = turnedSize(image, box.w, box.h, NaN);
  const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2];
  const upright = {
    x: cx - own.width / 2,
    y: cy - own.height / 2,
    w: own.width,
    h: own.height,
  };
  return `<g ${attrs({ transform: `rotate(${n(degrees)} ${n(cx)} ${n(cy)})` })}>${paint.image(upright, src, alt)}</g>`;
}

function lineContent(
  line: LayoutLine,
  lineX: number,
  lineY: number,
  paint: TextPaint,
  align: LineAlign,
): string {
  const runs = lineRuns(line);
  const out: string[] = [];
  const segments: LayoutRun[][] = [[]];
  for (const run of runs) {
    const image = run.inline.style?.image;
    // One that floats is drawn with the page.
    if (run.floating) continue;
    if (image) {
      const h = run.imageHeight ?? image.height ?? line.height;
      const bottom = lineY + (line.textHeight ?? line.height);
      out.push(
        docsImage(
          { x: lineX + run.x, y: bottom - h, w: run.width, h },
          image,
          paint,
        ),
      );
      segments.push([]);
    } else if (run.tab) {
      // What follows starts where the tab stop put it.
      segments.push([]);
    } else if (run.text && run.text !== '\n') {
      segments[segments.length - 1].push(run);
    }
  }
  const maxPx = Math.max(0, ...runs.map(runFontPx));
  const y = baselineY(line, lineY, maxPx || DEFAULT_FONT_PT * PX_PER_PT);
  for (const run of runs) {
    // An underscore is half an em wide in most faces, a dot or dash a quarter.
    const leader = tabLeaderText(
      run,
      (char) => runFontPx(run) * (char === '_' ? 0.5 : 0.25),
    );
    if (!leader) continue;
    const { x, text } = leader;
    out.push(
      `<text ${attrs({ x: lineX + x, y, textLength: run.x + run.width - x })}>${tspan(run, text, faceInk(paint), false)}</text>`,
    );
  }
  if (runs.some((r) => r.vertical)) {
    const draw = (ink: Ink) =>
      line.runs.map((r) => verticalRun(r, lineX, y, ink)).join('');
    out.push(inked(line.runs, y, lineX, paint, faceInk(paint), draw));
    return out.join('');
  }
  const box = (run: LayoutRun): Box => {
    // A word is painted as part of its run.
    const end = run.x + run.width - 0.5;
    const { x, width } =
      runs.find(
        (r) =>
          r.inlineIndex === run.inlineIndex &&
          r.x <= run.x &&
          r.x + r.width >= end,
      ) ?? run;
    return { x: lineX + x, y: lineY, w: width, h: line.height };
  };
  if (line.bidi) {
    const draw = (ink: Ink) =>
      runs.map((r) => bidiLineRun(r, lineX, y, ink)).join('');
    out.push(inked(runs, y, lineX, paint, faceInk(paint, box), draw));
    return out.join('');
  }
  // An underline or a square we draw goes where the layout has its text, so the
  // text has to.
  if (paint.place || runs.some((r) => underlineOf(r, paint) || hasBox(r))) {
    const draw = (ink: Ink) =>
      line.runs.map((r) => placedRun(r, lineX, y, ink)).join('');
    out.push(inked(line.runs, y, lineX, paint, faceInk(paint, box), draw));
    return out.join('');
  }
  const filled = segments.filter((seg) => seg.length > 0);
  // The layout spreads the words, not the characters, of a line with these.
  const distributed =
    align === 'distribute' &&
    !line.runs.some((r) => r.tab || r.inline.style?.image);
  let placed: Segment[];
  if (align === 'justify' || align === 'distribute') {
    placed = spreadWords(distributed ? [line.runs] : filled, distributed);
  } else {
    placed = filled.map((seg): Segment => {
      const left = seg[0].x;
      const last = seg[seg.length - 1];
      const right = last.x + last.width;
      if (filled.length > 1 || align === 'left') return { runs: seg, x: left };
      return align === 'center'
        ? { runs: seg, x: (left + right) / 2, anchor: 'middle' }
        : { runs: seg, x: right, anchor: 'end' };
    });
  }
  for (const { runs: seg, x: segX, anchor } of placed) {
    // Trailing spaces carry no ink but would shift centred/right text.
    const texts = seg.map((r) => r.text);
    texts[texts.length - 1] = (texts[texts.length - 1] ?? '').replace(
      /[^\S\u2007]+$/, // A fixed-width space is as good as ink.
      '',
    );
    if (!texts.some((t) => t.trim())) continue;
    // One scale for every run that has ink, or 1 and `tspan` approximates.
    const scales = new Set(
      seg.filter((r) => r.text.trim()).map((r) => charScaleOf(r)),
    );
    const mixed = scales.size > 1;
    const scale = mixed ? 1 : [...scales][0];
    const x = lineX + segX;
    const draw = (ink: Ink) =>
      `<text ${attrs({
        ...(scale === 1
          ? { x, y }
          : { transform: `translate(${x} ${y}) scale(${scale} 1)` }),
        'text-anchor': anchor,
      })} xml:space="preserve">` +
      seg
        .map((run, i) =>
          texts[i] ? tspan(run, texts[i], ink, mixed, scale) : '',
        )
        .join('') +
      '</text>';
    // A narrowed segment has its own coordinates, so it keeps a plain colour.
    const face = faceInk(paint, scale === 1 ? box : undefined);
    out.push(inked(seg, y, lineX, paint, face, draw));
  }
  return out.join('');
}

/**
 * A run of a turned body whose East-Asian (or all) glyphs stand upright. They
 * cannot flow with the turned ones in one `<text>`, so every piece goes at its
 * laid-out x, and the lines through the run are drawn rather than left to
 * `text-decoration`, which would turn with each glyph.
 */
function verticalRun(
  run: LayoutRun,
  lineX: number,
  y: number,
  ink: Ink,
): string {
  const style = run.inline.style ?? {};
  if (style.image || !run.text.trim()) return '';
  const fontPx = runFontPx(run);
  const x = lineX + run.x;
  const out: string[] = [];
  for (const p of drawnPieces(run.text, style, run.vertical) ?? []) {
    if (!p.text.trim()) continue;
    const px = x + (p.start > 0 ? run.charOffsets[p.start - 1] : 0);
    if (p.boxed) {
      out.push(boxMarkup(run, p, px, y, ink));
      continue;
    }
    const span = pieceTspan(run, p.text, p.scale, ink, true, 0, p.family);
    if (p.upright) {
      const at = uprightPlacement(
        p.text,
        px,
        y,
        fontPx * p.scale,
        charScaleOf(run),
      );
      out.push(
        `<text ${attrs({ transform: `translate(${at.cx} ${at.cy}) rotate(-90)`, x: at.dx, y: at.dy, 'text-anchor': 'middle' })}>${span}</text>`,
      );
    } else {
      out.push(
        `<text ${attrs({ x: px, y })} xml:space="preserve">${span}</text>`,
      );
    }
  }
  const { paint } = ink;
  const stroke = paint.color(style.color) ?? paint.defaultColor;
  const rule = (ly: number) =>
    `<line ${attrs({ x1: x, y1: ly, x2: x + run.width, y2: ly, stroke, 'stroke-width': 1 })}/>`;
  const kind = underlineOf(run, paint);
  if (kind) out.push(underlineMarkup(run, kind, x, y, ink));
  else if (style.underline || style.href) out.push(rule(y + 2));
  if (style.strikethrough) out.push(rule(y - fontPx * 0.3));
  return out.join('');
}

/**
 * A run of a line with right-to-left text, at its laid-out x: rasterizers
 * order the words of one `<text>` from the left whatever its `direction`.
 */
function bidiLineRun(
  run: LayoutRun,
  lineX: number,
  y: number,
  ink: Ink,
): string {
  if (run.inline.style?.image || run.tab || !run.text.trim()) return '';
  const x = lineX + run.x + (run.rtl ? run.width : 0);
  let text = run.text;
  if (run.rtl) {
    text = text.trimEnd();
    // Marks around it turn punctuation at the edge of the word as well.
    if (/^[^\p{L}]|[^\p{L}\p{M}]$/u.test(text)) text = `\u200F${text}\u200F`;
  }
  const kind = underlineOf(run, ink.paint);
  const at = { x, y, 'text-anchor': run.rtl ? 'end' : undefined };
  if (!kind && ink.paint.place !== 'fit' && !hasBox(run)) {
    return `<text ${attrs(at)} xml:space="preserve">${tspan(run, text, ink, true, 1)}</text>`;
  }
  if (!run.rtl) return placedRun(run, lineX, y, ink);
  const width = inkRight(run) - run.x;
  const span = pieceTspan(run, text, 1, ink, false, 0, undefined, width);
  return (
    `<text ${attrs(at)} xml:space="preserve">${span}</text>` +
    (kind ? underlineMarkup(run, kind, lineX + run.x, y, ink) : '')
  );
}

/**
 * The bullet or number of a list item's first line. Only a presentation
 * passes the `font` it draws the marker in.
 */
export function paintListMarker(
  block: Block,
  line: LayoutLine,
  blockX: number,
  lineY: number,
  label: string | undefined,
  paint: TextPaint,
  font?: ReturnType<typeof listMarkerFont>,
): string {
  if (isMarkerCollapsed(block)) return '';
  const first = block.inlines?.[0]?.style ?? {};
  const fontPx = markerFontSize(block, DEFAULT_FONT_PT) * PX_PER_PT;
  const marker = listMarkerText(block, label);
  const right = line.markerRight;
  const x =
    blockX + (right ?? listMarkerX(block, lineTextX(line), line.markerShift));
  const y = baselineY(line, lineY, fontPx);
  const src = block.listKind === 'unordered' && block.marker?.image?.src;
  if (src && typeof src === 'string') {
    // Its own proportions are unknown here.
    const { width: side } = bulletPictureBox({ width: 1, height: 1 }, fontPx);
    const left = right === undefined ? x : x - side;
    return paint.image(
      { x: left, y: y - side, w: side, h: side },
      src,
      undefined,
    );
  }
  return `<text ${attrs({
    x,
    y,
    'text-anchor': right === undefined ? undefined : 'end',
    'font-size': font
      ? font.sizePt * PX_PER_PT * (font.latin ? LATIN_BULLET_SCALE : 1)
      : fontPx,
    'font-weight': font?.bold ? 700 : undefined,
    'font-style': font?.italic ? 'italic' : undefined,
    'font-family': fontStack(paint.defaultFont),
    fill: paint.color(block.marker?.color ?? first.color) ?? paint.defaultColor,
  })}>${esc(marker)}</text>`;
}

/**
 * Every line of a non-paginated layout (a slide text body), offset by
 * (`originX`, `originY`). Tables inside a text body are not expected.
 */
export function paintLayout(
  layout: DocumentLayout,
  originX: number,
  originY: number,
  paint: TextPaint,
): string {
  const out: string[] = [];
  // The editor's own numbering, so labels match what people see.
  const marked = (b: Block) => !(layout.skipsEmptyItems && isEmptyListItem(b));
  const labels = computeListCounters(
    layout.blocks.map((b) => b.block).filter(marked),
  );
  const noText = ['table', 'page-break', 'horizontal-rule'];
  // All highlights first, as the editor paints them: tight lines overlap, and
  // a highlight must not cover the letters of the line above.
  for (const { block, x, y, lines } of layout.blocks) {
    if (noText.includes(block.type)) continue;
    for (const line of lines) {
      out.push(
        lineHighlights(
          line,
          originX + x + (line.x ?? 0),
          originY + y + line.y,
          paint,
        ),
      );
    }
  }
  for (const lb of layout.blocks) {
    const block = lb.block;
    if (block.type === 'table' || block.type === 'page-break') continue;
    const blockX = originX + lb.x;
    const blockY = originY + lb.y;
    if (block.type === 'horizontal-rule') {
      out.push(horizontalRule(blockX, blockY + lb.height / 2, lb.width));
      continue;
    }
    lb.lines.forEach((line, li) => {
      const lineX = blockX + (line.x ?? 0);
      const lineY = blockY + line.y;
      const { alignment, justifyKind } = block.style ?? {};
      const distributed =
        alignment === 'justify' &&
        (justifyKind === 'distribute' ||
          (justifyKind === 'thai' && li < lb.lines.length - 1));
      out.push(
        lineContent(
          line,
          lineX,
          lineY,
          paint,
          distributed ? 'distribute' : alignment,
        ),
      );
      if (li === 0 && block.type === 'list-item' && marked(block)) {
        out.push(
          paintListMarker(
            block,
            line,
            lineX,
            lineY,
            labels.get(block.id),
            paint,
            listMarkerFont(block, DEFAULT_FONT_PT),
          ),
        );
      }
    });
  }
  return out.join('');
}

export function horizontalRule(x: number, y: number, w: number): string {
  return `<line ${attrs({ x1: x, y1: y, x2: x + w, y2: y, stroke: '#c7c7c7', 'stroke-width': 1 })}/>`;
}
