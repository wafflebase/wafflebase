import {
  computeListCounters,
  drawnPieces,
  listMarkerText,
  listMarkerX,
  uprightPlacement,
} from '@wafflebase/docs';
import type {
  Block,
  DocumentLayout,
  LayoutLine,
  LayoutRun,
} from '@wafflebase/docs';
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

export type LineAlign = 'left' | 'center' | 'right' | 'justify';

/**
 * `approximateScale`: give the run about its `charScale`d width on its own,
 * by a smaller size when narrowed and by letter spacing when widened (a
 * larger size would grow into the lines around it).
 */
function tspan(
  run: LayoutRun,
  text: string,
  paint: TextPaint,
  approximateScale: boolean,
): string {
  // Capitals change the drawn text, and small ones its size.
  const pieces = drawnPieces(text, run.inline.style?.caps);
  if (!pieces) return pieceTspan(run, text, 1, paint, approximateScale);
  return pieces
    .map((p) => pieceTspan(run, p.text, p.scale, paint, approximateScale))
    .join('');
}

function pieceTspan(
  run: LayoutRun,
  text: string,
  pieceScale: number,
  paint: TextPaint,
  approximateScale: boolean,
): string {
  const style = run.inline.style ?? {};
  const scale = approximateScale ? charScaleOf(run) : 1;
  const fontPx = runFontPx(run);
  const decoration = [
    !run.vertical && (style.underline || style.href) ? 'underline' : '',
    !run.vertical && style.strikethrough ? 'line-through' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `<tspan ${attrs({
    'font-size': fontPx * pieceScale * Math.min(scale, 1),
    // Half an em is about an average glyph's advance.
    'letter-spacing': scale > 1 ? (scale - 1) * fontPx * 0.5 : undefined,
    'font-family': fontStack(style.fontFamily ?? paint.defaultFont),
    'font-weight': style.bold ? 700 : undefined,
    'font-style': style.italic ? 'italic' : undefined,
    'text-decoration': decoration || undefined,
    'baseline-shift': style.superscript
      ? 'super'
      : style.subscript
        ? 'sub'
        : undefined,
    fill: paint.color(style.color) ?? paint.defaultColor,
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
 * segments and keep their laid-out boxes.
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
    } else if (run.text && run.text !== '\n') {
      segments[segments.length - 1].push(run);
    }
  }
  const maxPx = Math.max(0, ...runs.map(runFontPx));
  const y = baselineY(line, lineY, maxPx || DEFAULT_FONT_PT * PX_PER_PT);
  if (runs.some((r) => r.vertical)) {
    out.push(...line.runs.map((r) => verticalRun(r, lineX, y, paint)));
    return out.join('');
  }
  const single = segments.filter((seg) => seg.length > 0).length === 1;
  for (const seg of segments) {
    // Trailing spaces carry no ink but would shift centred/right text.
    const texts = seg.map((r) => r.text);
    texts[texts.length - 1] = (texts[texts.length - 1] ?? '').replace(
      /\s+$/,
      '',
    );
    if (!texts.some((t) => t.trim())) continue;
    const first = seg[0];
    const last = seg[seg.length - 1];
    const left = lineX + first.x;
    const right = lineX + last.x + last.width;
    // One scale for every run that has ink, or 1 and `tspan` approximates.
    const scales = new Set(
      seg.filter((r) => r.text.trim()).map((r) => charScaleOf(r)),
    );
    const mixed = scales.size > 1;
    const scale = mixed ? 1 : [...scales][0];
    let x = left;
    let anchor: string | undefined;
    if (single && align === 'center') {
      x = (left + right) / 2;
      anchor = 'middle';
    } else if (single && align === 'right') {
      x = right;
      anchor = 'end';
    }
    out.push(
      `<text ${attrs({
        ...(scale === 1
          ? { x, y }
          : { transform: `translate(${x} ${y}) scale(${scale} 1)` }),
        'text-anchor': anchor,
      })} xml:space="preserve">` +
        seg
          .map((run, i) => (texts[i] ? tspan(run, texts[i], paint, mixed) : ''))
          .join('') +
        '</text>',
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
  paint: TextPaint,
): string {
  const style = run.inline.style ?? {};
  if (style.image || !run.text.trim()) return '';
  const fontPx = runFontPx(run);
  const x = lineX + run.x;
  const out: string[] = [];
  for (const p of drawnPieces(run.text, style.caps, run.vertical) ?? []) {
    if (!p.text.trim()) continue;
    const px = x + (p.start > 0 ? run.charOffsets[p.start - 1] : 0);
    const span = pieceTspan(run, p.text, p.scale, paint, true);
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
  const stroke = paint.color(style.color) ?? paint.defaultColor;
  const rule = (ly: number) =>
    `<line ${attrs({ x1: x, y1: ly, x2: x + run.width, y2: ly, stroke, 'stroke-width': 1 })}/>`;
  if (style.underline || style.href) out.push(rule(y + 2));
  if (style.strikethrough) out.push(rule(y - fontPx * 0.3));
  return out.join('');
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
  const pt = block.marker?.fontSize ?? first.fontSize ?? DEFAULT_FONT_PT;
  const fontPx = pt * PX_PER_PT;
  const marker = listMarkerText(block, label);
  return `<text ${attrs({
    x: blockX + listMarkerX(block, line.runs[0]?.x),
    y: baselineY(line, lineY, fontPx),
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
      const lineY = blockY + line.y;
      out.push(paintLine(line, blockX, lineY, paint, block.style?.alignment));
      if (li === 0 && block.type === 'list-item') {
        out.push(
          paintListMarker(
            block,
            line,
            blockX,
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
