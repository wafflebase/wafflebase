import {
  computeListCounters,
  drawnPieces,
  listMarkerText,
  lineTextX,
  listMarkerX,
  markerFontSize,
  uprightPlacement,
} from '@wafflebase/docs';
import type {
  Block,
  DocumentLayout,
  LayoutLine,
  LayoutRun,
} from '@wafflebase/docs';
import type { Box } from './paint';
import { attrs, esc, fontStack } from './svg';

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

export interface TextPaint {
  /** Resolve a stored colour (hex string or `{kind}` object) to `#rrggbb`. */
  color: (stored: unknown) => string | undefined;
  /** The gradient or pattern a stored colour stands for, spanning `box`. */
  fill?: (stored: unknown, box: Box) => string | undefined;
  /** A blur filter of `px` standard deviation. */
  blur?: (px: number) => string;
  /** Colour of a run with no colour of its own. */
  defaultColor: string;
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

function runFontPx(run: LayoutRun): number {
  const style = run.inline.style ?? {};
  const pt = style.fontSize ?? DEFAULT_FONT_PT;
  const shrink = style.superscript || style.subscript ? 0.6 : 1;
  return pt * PX_PER_PT * shrink;
}

/**
 * A line's runs with word-split pieces of one inline joined back together:
 * the layout engine breaks runs at word boundaries, and one `<text>` per
 * inline keeps the markup small and lets the font kern across words.
 */
export function lineRuns(line: LayoutLine): LayoutRun[] {
  const out: LayoutRun[] = [];
  for (const run of line.runs ?? []) {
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

/** The letter spacing of a run in px; layout adds that of distributed text. */
function letterSpacingPx(run: LayoutRun): number {
  const style = run.inline.style ?? {};
  const shrink = style.superscript || style.subscript ? 0.6 : 1;
  return (style.letterSpacing ?? 0) * PX_PER_PT * shrink;
}

/** How the glyphs of a run are coloured, in one of the passes over a line. */
interface Ink {
  paint: TextPaint;
  glyphs: (run: LayoutRun) => Record<string, string | number | undefined>;
}

const NO_INK = { fill: 'none' };

/** The text itself: its fill, then its outline over that. */
function faceInk(paint: TextPaint, box?: (run: LayoutRun) => Box): Ink {
  return {
    paint,
    glyphs: (run) => {
      const { color, textEffects } = run.inline.style ?? {};
      const plain = paint.color(color) ?? paint.defaultColor;
      return {
        fill: textEffects?.hollow
          ? 'none'
          : ((box && paint.fill?.(color, box(run))) ?? plain),
        ...outline(run, paint, textEffects?.outline?.color),
      };
    },
  };
}

function outline(run: LayoutRun, paint: TextPaint, color: unknown) {
  const line = run.inline.style?.textEffects?.outline;
  const stroke = line && paint.color(color);
  return stroke
    ? {
        stroke,
        'stroke-width': line.width * PX_PER_PT,
        'stroke-linejoin': 'round',
      }
    : {};
}

/**
 * What lies under a line's text: a blurred copy of it per glow and shadow.
 * The runs without that effect stay in the copy, unpainted, so that the ones
 * with it flow to the same place.
 */
function underLine(
  runs: LayoutRun[],
  paint: TextPaint,
  draw: (ink: Ink) => string,
): string {
  const out: string[] = [];
  const seen = new Set<unknown>();
  for (const { inline } of runs) {
    const effects = inline.style?.textEffects;
    if (!effects || seen.has(inline)) continue;
    seen.add(inline);
    const only = (glyphs: Ink['glyphs']): Ink => ({
      paint,
      glyphs: (run) => (run.inline === inline ? glyphs(run) : NO_INK),
    });
    const { glow, shadow } = effects;
    const glowColor = glow && paint.color(glow.color);
    if (glow && glowColor) {
      const px = glow.radius * PX_PER_PT;
      const ink = only(() => ({
        fill: glowColor,
        stroke: glowColor,
        'stroke-width': px,
        'stroke-linejoin': 'round',
      }));
      // A canvas `shadowBlur` is twice the standard deviation.
      out.push(
        `<g ${attrs({ filter: paint.blur?.(px / 2) })}>${draw(ink)}</g>`,
      );
    }
    const cast = shadow && paint.color(shadow.color);
    if (shadow && cast) {
      const ink = only((run) => ({
        fill: effects.hollow ? 'none' : cast,
        ...outline(run, paint, shadow.color),
      }));
      const transform = `translate(${shadow.dx * PX_PER_PT} ${shadow.dy * PX_PER_PT})`;
      const filter =
        shadow.blur > 0
          ? paint.blur?.((shadow.blur * PX_PER_PT) / 2)
          : undefined;
      out.push(`<g ${attrs({ transform, filter })}>${draw(ink)}</g>`);
    }
  }
  return out.join('');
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
 * `spaced`: apply the run's letter spacing. `approximateScale`: give the run about its `charScale`d width on its own,
 * by a smaller size when narrowed and by letter spacing when widened (a
 * larger size would grow into the lines around it).
 */
function tspan(
  run: LayoutRun,
  text: string,
  ink: Ink,
  approximateScale: boolean,
  spaced = false,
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
  spaced = false,
  family?: string,
): string {
  const style = run.inline.style ?? {};
  const scale = approximateScale ? charScaleOf(run) : 1;
  const fontPx = runFontPx(run);
  // Half an em is about an average glyph's advance.
  const widen = scale > 1 ? (scale - 1) * fontPx * 0.5 : 0;
  const spacing = spaced ? letterSpacingPx(run) : 0;
  const decoration = [
    !run.vertical && (style.underline || style.href) ? 'underline' : '',
    !run.vertical && style.strikethrough ? 'line-through' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `<tspan ${attrs({
    'font-size': fontPx * pieceScale * Math.min(scale, 1),
    'letter-spacing': widen + spacing || undefined,
    'font-family': fontStack(family ?? style.fontFamily ?? paint.defaultFont),
    'font-weight': style.bold ? 700 : undefined,
    'font-style': style.italic ? 'italic' : undefined,
    'text-decoration': decoration || undefined,
    'baseline-shift': style.superscript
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
  const runs = lineRuns(line);
  const out: string[] = [];
  // Highlights stay at their estimated boxes (the flowed text may shift a little).
  for (const run of runs) {
    const bg = run.inline.style?.image
      ? undefined
      : paint.color(run.inline.style?.backgroundColor);
    if (bg && run.text.trim()) {
      out.push(
        `<rect ${attrs({ x: lineX + run.x, y: lineY, width: run.width, height: line.height, fill: bg })}/>`,
      );
    }
  }
  const segments: LayoutRun[][] = [[]];
  for (const run of runs) {
    const image = run.inline.style?.image;
    if (image) {
      const h = run.imageHeight ?? image.height ?? line.height;
      const bottom = lineY + (line.textHeight ?? line.height);
      out.push(
        paint.image(
          { x: lineX + run.x, y: bottom - h, w: run.width, h },
          image.src,
          image.alt,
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
  if (runs.some((r) => r.vertical)) {
    const draw = (ink: Ink) =>
      line.runs.map((r) => verticalRun(r, lineX, y, ink)).join('');
    out.push(underLine(line.runs, paint, draw), draw(faceInk(paint)));
    return out.join('');
  }
  if (line.bidi) {
    const draw = (ink: Ink) =>
      runs.map((r) => bidiLineRun(r, lineX, y, ink)).join('');
    const box = (run: LayoutRun): Box => ({
      x: lineX + run.x,
      y: lineY,
      w: run.width,
      h: line.height,
    });
    out.push(underLine(runs, paint, draw), draw(faceInk(paint, box)));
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
      /\s+$/,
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
          texts[i] ? tspan(run, texts[i], ink, mixed, distributed) : '',
        )
        .join('') +
      '</text>';
    // A narrowed segment has its own coordinates, so it keeps a plain colour.
    const box = (run: LayoutRun): Box => ({
      x: lineX + run.x,
      y: lineY,
      w: run.width,
      h: line.height,
    });
    out.push(
      underLine(seg, paint, draw),
      draw(faceInk(paint, scale === 1 ? box : undefined)),
    );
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
    const span = pieceTspan(run, p.text, p.scale, ink, true, false, p.family);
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
  if (style.underline || style.href) out.push(rule(y + 2));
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
  return `<text ${attrs({ x, y, 'text-anchor': run.rtl ? 'end' : undefined })} xml:space="preserve">${tspan(run, text, ink, true)}</text>`;
}

/** The bullet or number of a list item's first line. */
export function paintListMarker(
  block: Block,
  line: LayoutLine,
  blockX: number,
  lineY: number,
  label: string | undefined,
  paint: TextPaint,
): string {
  const first = block.inlines?.[0]?.style ?? {};
  const fontPx = markerFontSize(block, DEFAULT_FONT_PT) * PX_PER_PT;
  const marker = listMarkerText(block, label);
  const right = line.markerRight;
  const x = blockX + (right ?? listMarkerX(block, lineTextX(line)));
  const y = baselineY(line, lineY, fontPx);
  const src = block.listKind === 'unordered' && block.marker?.image?.src;
  if (src && typeof src === 'string') {
    const left = right === undefined ? x : x - fontPx;
    return paint.image(
      { x: left, y: y - fontPx, w: fontPx, h: fontPx },
      src,
      undefined,
    );
  }
  return `<text ${attrs({
    x,
    y,
    'text-anchor': right === undefined ? undefined : 'end',
    'font-size': fontPx,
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
  const labels = computeListCounters(layout.blocks.map((b) => b.block));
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
        paintLine(
          line,
          lineX,
          lineY,
          paint,
          distributed ? 'distribute' : alignment,
        ),
      );
      if (li === 0 && block.type === 'list-item') {
        out.push(
          paintListMarker(
            block,
            line,
            lineX,
            lineY,
            labels.get(block.id),
            paint,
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
