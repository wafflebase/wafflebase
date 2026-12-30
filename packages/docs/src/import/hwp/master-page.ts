/**
 * 바탕쪽 (master page) text → header placement.
 *
 * The model has no page layer: the text of a master page's text boxes
 * stands in for an empty header. Hangul draws a text box at an absolute
 * place on the paper; the header is a band of paragraphs `marginFromEdge`
 * below the paper top, laid out across the body width. This module carries
 * the box's place into that band as far as the model allows:
 *
 * - horizontally, through the paragraph's alignment and left indent (the
 *   model has no right indent, so a box centred or right-aligned left of
 *   where the band would put it falls back to left alignment at the box's
 *   text edge);
 * - vertically, through `marginFromEdge`, solved so the first line's
 *   baseline lands where Hangul's does — when the box's text starts inside
 *   the header band; a box further down keeps the default edge.
 *
 * The box's outline and fill have no paragraph equivalent (`BlockStyle`
 * carries no border or shading); the mapper reports a visible one as a
 * flattened text box.
 */
import type { Block, BlockStyle } from '../../model/types.js';
import { docsSingleLineMetrics } from '../../view/font-metrics.js';
import { hangulPaging } from '../../view/header-footer-layout.js';
import { hwpUnitToPx } from '../units.js';
import { fontHeightEm, percentPitchPt } from './map-style.js';
import type { HwpControl, HwpPageDef, HwpParagraph, HwpParaShape, HwpShape } from './ir.js';

/** A master-page paragraph and the text box holding it (none = the page's own). */
export interface MasterText {
  para: HwpParagraph;
  box?: HwpShape;
}

/** Px slack under which a box counts as centred / flush with the band edge. */
const TOLERANCE_PX = 1;
/** Hangul puts a line's baseline at 85 % of its text height (rhwp `LineSeg`). */
const HWP_BASELINE_RATIO = 0.85;
/** The same in 맑은 고딕, in em, where a line is as high as the font. */
const MALGUN_BASELINE_EM = 1.089;

/**
 * The text a master page shows: its own non-empty paragraphs (objects
 * stripped) and the paragraphs of its text boxes, in reading order.
 * Pictures, tables and bare shapes have no header equivalent.
 */
export function masterPageItems(paras: HwpParagraph[] | undefined, box?: HwpShape): MasterText[] {
  const out: MasterText[] = [];
  const visitControl = (c: HwpControl, owner: HwpShape | undefined): void => {
    if (c.kind !== 'shape') return;
    // A group member sits where its group does: the group is the box.
    const holder = owner ?? c;
    for (const item of masterPageItems(c.textParagraphs, holder)) out.push(item);
    for (const child of c.children ?? []) visitControl(child, holder);
  };
  for (const p of paras ?? []) {
    const own = p.inlines.filter((i) => i.kind !== 'control');
    if (own.some((i) => (i.kind === 'text' ? i.text.trim().length > 0 : i.kind === 'pageNumber'))) {
      out.push(box ? { para: { ...p, inlines: own }, box } : { para: { ...p, inlines: own } });
    }
    for (const inline of p.inlines) if (inline.kind === 'control') visitControl(inline.control, box);
  }
  return out;
}

/** Paper geometry (px) the placement resolves against. */
export interface PaperFrame {
  width: number;
  height: number;
  /** Body box: also the header band's horizontal extent. */
  bodyLeft: number;
  bodyRight: number;
  bodyTop: number;
  bodyBottom: number;
}

export function paperFrame(pd: HwpPageDef): PaperFrame {
  const width = hwpUnitToPx(pd.landscape ? pd.height : pd.width);
  const height = hwpUnitToPx(pd.landscape ? pd.width : pd.height);
  return {
    width,
    height,
    bodyLeft: hwpUnitToPx(pd.marginLeft + pd.marginGutter),
    bodyRight: width - hwpUnitToPx(pd.marginRight),
    bodyTop: hwpUnitToPx(pd.marginTop + pd.marginHeader),
    bodyBottom: height - hwpUnitToPx(pd.marginBottom + pd.marginFooter),
  };
}

/** A box's rectangle on the paper (px), or undefined when it has no place. */
export interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where Hangul draws a master-page object (rhwp `ObjectPlacementFrame`
 * on a master page): paper = the whole sheet, page = the body box, column
 * and paragraph = the body horizontally and the paper vertically. The first
 * page is odd, so inside/outside read as left/right (top/bottom).
 */
export function boxRect(box: Pick<HwpShape, 'width' | 'height' | 'placement' | 'position'>, paper: PaperFrame): BoxRect | undefined {
  const pos = box.position;
  if (!pos || box.placement === 'inline') return undefined;
  const width = hwpUnitToPx(box.width);
  const height = hwpUnitToPx(box.height);
  const [refX, refW] = pos.horzRelTo === 'paper' ? [0, paper.width] : [paper.bodyLeft, paper.bodyRight - paper.bodyLeft];
  const [refY, refH] =
    pos.vertRelTo === 'page' ? [paper.bodyTop, paper.bodyBottom - paper.bodyTop] : [0, paper.height];
  const h = hwpUnitToPx(pos.horzOffset);
  const v = hwpUnitToPx(pos.vertOffset);
  const x =
    pos.horzAlign === 'center'
      ? refX + (refW - width) / 2 + h
      : pos.horzAlign === 'right' || pos.horzAlign === 'outside'
        ? refX + refW - width - h
        : refX + h;
  const y =
    pos.vertAlign === 'center'
      ? refY + (refH - height) / 2 + v
      : pos.vertAlign === 'bottom' || pos.vertAlign === 'outside'
        ? refY + refH - height - v
        : refY + v;
  return [x, y, width, height].every(Number.isFinite) ? { x, y, width, height } : undefined;
}

/**
 * Alignment and left indent that put a paragraph drawn in the box's text
 * area `[textLeft, textRight]` at the same x inside the band
 * `[bandLeft, bandRight]`. The style's own left indent (from the paragraph
 * shape) is measured inside the box.
 */
export function placeHorizontally(
  style: BlockStyle,
  textLeft: number,
  textRight: number,
  bandLeft: number,
  bandRight: number,
): Pick<BlockStyle, 'alignment' | 'marginLeft'> {
  const start = textLeft + (style.marginLeft ?? 0);
  const maxIndent = Math.max(0, bandRight - bandLeft - 1);
  const indent = (v: number) => round2(Math.min(maxIndent, Math.max(0, v)));
  const leftAt = { alignment: 'left' as const, marginLeft: indent(start - bandLeft) };
  switch (style.alignment) {
    case 'center': {
      // Centred in [bandLeft + indent, bandRight]: solve the indent for the box's centre.
      const centre = (start + textRight) / 2;
      const offset = 2 * centre - bandLeft - bandRight;
      if (offset < -TOLERANCE_PX) return leftAt;
      return { alignment: 'center', marginLeft: indent(offset) };
    }
    case 'right':
      if (textRight < bandRight - TOLERANCE_PX) return leftAt;
      return { alignment: 'right', marginLeft: indent(start - bandLeft) };
    default:
      return { alignment: style.alignment, marginLeft: indent(start - bandLeft) };
  }
}

/**
 * Hangul's first baseline in a text box (px from the paper top): the text
 * block sits at the top, middle or bottom of the box's inner area, and the
 * baseline of the first line is below its top.
 * `lines` are the box's paragraphs' text height, baseline and pitch (px) in order.
 */
export function hangulFirstBaseline(box: HwpShape, rect: BoxRect, lines: { height: number; baseline: number; pitch: number }[]): number {
  const tb = box.textBox;
  const top = rect.y + hwpUnitToPx(tb?.marginTop ?? 0);
  const bottom = rect.y + rect.height - hwpUnitToPx(tb?.marginBottom ?? 0);
  // The last line ends at its text; the spacing only separates lines.
  const textHeight = lines.reduce((sum, l, i) => sum + (i < lines.length - 1 ? l.pitch : l.height), 0);
  const lineTop =
    tb?.verticalAlign === 'middle'
      ? top + (bottom - top - textHeight) / 2
      : tb?.verticalAlign === 'bottom'
        ? bottom - textHeight
        : top;
  return lineTop + (lines[0]?.baseline ?? 0);
}

/** How far down a line of `sizePx` its baseline is: 85 %, or as the font has it where the line is as high as that. */
export function hangulBaseline(ps: HwpParaShape, sizePx: number, family: string | undefined): number {
  return sizePx * (fontHeightEm(ps, family) === 1 ? HWP_BASELINE_RATIO : MALGUN_BASELINE_EM);
}

/** Hangul's line pitch for a paragraph shape in a font of `family` at `sizePx`. */
export function hangulLinePitch(ps: HwpParaShape, sizePx: number, family: string | undefined): number {
  const size = sizePx * fontHeightEm(ps, family);
  switch (ps.lineSpacingType) {
    case 'fixed':
      return hwpUnitToPx(ps.lineSpacing);
    case 'atLeast':
      return Math.max(size, hwpUnitToPx(ps.lineSpacing));
    case 'betweenLines':
      return size + hwpUnitToPx(ps.lineSpacing);
    default:
      return percentPitchPt(size * (72 / 96), ps.lineSpacing || 100) * (96 / 72);
  }
}

/** The part of that pitch below the text. */
export function hangulLineGap(ps: HwpParaShape, sizePx: number, family: string | undefined): number {
  return hangulLinePitch(ps, sizePx, family) - sizePx * fontHeightEm(ps, family);
}

/**
 * The docs layout's first baseline below a block's top (px): its top
 * margin plus the font's `above` share of a single line, squeezed when the
 * spacing is under 1.0, or where Hangul has it (`assignFontRelativeLineHeights`).
 */
export function docsFirstBaseline(block: Block): number {
  const run = block.inlines[0]?.style;
  const size = ((run?.fontSize ?? 11) * 96) / 72;
  const m = docsSingleLineMetrics(run?.fontFamily ?? '');
  const single = (m.above + m.below) * size || size;
  const spaced = Math.max(single * Math.max(0, block.style.lineHeight || 1), size);
  const squeeze = Math.min(1, spaced / single);
  const baseline = hangulPaging(block) ? size * HWP_BASELINE_RATIO : m.above * size * squeeze;
  return (block.style.marginTop ?? 0) + baseline;
}

/** True when the box would show a line or a non-white fill on the page. */
export function hasVisibleFrame(box: HwpShape): boolean {
  const tb = box.textBox;
  if (!tb) return false;
  return tb.stroke !== undefined || (tb.fill !== undefined && !/^#?f{6}$/i.test(tb.fill));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
