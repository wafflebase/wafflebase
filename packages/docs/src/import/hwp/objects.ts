/**
 * Where a floating object of a paragraph goes, in px.
 *
 * Measured on the layouts Hangul stored in 241 press releases: an object the text
 * goes above and below (자리차지) starts at its offset from the top of its
 * paragraph, and takes its height and outer margins. Lines that end above it
 * stay above, the others go below. The line of a paragraph without text is no
 * further down for it, so the object and that line take the higher of the two.
 */
import { normalizeFloat } from '../../model/image-float.js';
import type { ImageData, Inline } from '../../model/types.js';
import { hwpUnitToPx } from '../units.js';
import type { HwpControl, HwpObjectPosition, HwpParagraph, HwpPlacement, HwpShape, HwpTable } from './ir.js';

/** Least room (px) beside an object for Hangul to set text in: it did so in 23, not in 9. */
export const MIN_BESIDE = 16;

/** What the placement of a table, picture or shape hangs on. */
export interface HwpObjectBox {
  width?: number;
  height?: number;
  placement: HwpPlacement;
  position?: HwpObjectPosition;
  outerMargin?: [number, number, number, number];
}

/**
 * How an object stands to the text: a character of it (`text`), with room of
 * its own height (`block`), or with none (`over`). A floating object of a file
 * that does not say (HWP 3.x) is a character.
 */
export type ObjectLayer = 'text' | 'block' | 'over';

export function isObject(c: HwpControl): c is Extract<HwpControl, { kind: 'table' | 'picture' | 'shape' }> {
  return c.kind === 'table' || c.kind === 'picture' || c.kind === 'shape';
}

/** Top edge of an object placed from its paragraph, from the top of it; above it only for one that takes no room (`over`). */
export function topInParagraph({ position, outerMargin }: HwpObjectBox, over = false): number {
  if (position?.vertRelTo !== 'para' || position.vertAlign !== 'top') return 0;
  return Math.max(over ? -Infinity : 0, hwpUnitToPx(position.vertOffset)) + hwpUnitToPx(outerMargin?.[2] ?? 0);
}

/** Whether it ends above a paragraph that is the first of its page: letterheads have a logo there. */
function inTopMargin({ position, height = 0, outerMargin }: HwpObjectBox, own: HwpParagraph): boolean {
  return own.laidOut?.top === 0 && position?.vertAlign === 'top' && position.vertOffset + height + (outerMargin?.[3] ?? 0) <= 0;
}

/** `left` is where the object starts in text `width` px wide, and `next` the paragraph after its own. */
export function layerOf(
  object: HwpObjectBox, left: number, width: number, own: HwpParagraph, next: HwpParagraph | undefined, hasText: boolean,
): ObjectLayer {
  const { position: pos, placement } = object;
  if (placement === 'inline' || !pos?.wrap) return 'text';
  if (pos.wrap === 'front' || pos.wrap === 'behind' || pos.vertRelTo !== 'para') return 'over';
  // A line drawn across the text keeps nothing clear.
  if (pos.wrap === 'topBottom') return hwpUnitToPx(object.height ?? 0) < 1 || inTopMargin(object, own) ? 'over' : 'block';
  const objectWidth = hwpUnitToPx(object.width ?? 0);
  if (Math.max(left, width - left - objectWidth) < MIN_BESIDE) return 'block';
  if (hasText) return 'over';
  return next && startsBeside(own, next, topInParagraph(object) + hwpUnitToPx(object.height ?? 0)) ? 'over' : 'block';
}

/** Whether Hangul laid `next` out less than `bottom` px below the top of `own`, on the same page. */
export function startsBeside(own: HwpParagraph, next: HwpParagraph, bottom: number): boolean {
  if (!own.laidOut || !next.laidOut) return false;
  const down = hwpUnitToPx(next.laidOut.top - own.laidOut.top);
  return down > 0 && down < bottom - 1;
}

/** A picture and its place: from the left of the column and the top of its paragraph, or of the page. */
export interface PlacedPicture {
  image: ImageData;
  x: number;
  y: number;
  /** Outer margin below it. */
  below: number;
  fromPage?: boolean;
  /** `x` is from the text area of the page instead, for one in a table. */
  acrossPage?: boolean;
  behind?: boolean;
  /** Place in the stack of its layer. */
  z?: number;
}

/** `picture` as an inline that takes no room, in a paragraph whose first line is `top` px down. */
export function floatInline(picture: PlacedPicture, top: number, style: Inline['style'] = {}): Inline {
  const { image, x, y, fromPage, behind } = picture;
  const round = (v: number) => Math.round(v * 100) / 100;
  const float = normalizeFloat({ x: round(x), y: round(fromPage ? y : y - top), fromPage, behind });
  return {
    text: '\uFFFC',
    style: {
      ...style,
      image: {
        ...image,
        ...(float && { float }),
      },
    },
  };
}

/** Whether `shape`, or a member of it, is a box of text. */
function holdsText(shape: HwpShape): boolean {
  return (shape.textParagraphs?.length ?? 0) > 0 || (shape.children ?? []).some((c) => c.kind === 'shape' && holdsText(c));
}

/**
 * `p` with the text boxes and groups drawn over an empty cell of its table as
 * what that cell holds: authors leave a cell empty for the chart they draw over
 * it, and beside the table both would take their height. `topOf` is where an
 * object of the paragraph is, from the top of it. Only cells as wide as the
 * table, where the height alone says which one it is.
 */
export function intoEmptyCells(p: HwpParagraph, topOf: (object: HwpObjectBox) => number | undefined): HwpParagraph {
  const controls = p.inlines.flatMap((i) => (i.kind === 'control' ? [i.control] : []));
  const boxes = controls.filter((c): c is HwpShape => c.kind === 'shape' && c.placement === 'floating'
    && (c.position?.wrap === 'front' || c.position?.wrap === 'behind') && holdsText(c));
  const table = controls.find((c) => c.kind === 'table');
  if (!table || boxes.length === 0) return p;
  // Which line of its text a treat-as-char one is on is not known.
  if (table.placement === 'inline' && p.inlines.some((i) => i.kind === 'text' && i.text.trim() !== '')) return p;
  const heights = new Map<number, number>();
  const free = new Map<number, HwpTable['cells'][number]>();
  for (const cell of table.cells) {
    if (cell.rowSpan !== 1) continue;
    heights.set(cell.row, Math.max(heights.get(cell.row) ?? 0, hwpUnitToPx(cell.height ?? 0)));
    if (cell.colSpan === table.colCount && cell.paragraphs.length === 1 && cell.paragraphs[0].inlines.length === 0) free.set(cell.row, cell);
  }
  // A drawing per row at most, both from the top down.
  const drawn = boxes.flatMap((box) => {
    const top = topOf(box);
    return top === undefined ? [] : [{ box, top }];
  }).sort((a, b) => a.top - b.top);
  const taken = new Map<HwpTable['cells'][number], HwpShape>();
  let above = topInParagraph(table);
  let next = 0;
  for (const row of [...heights.keys()].sort((a, b) => a - b)) {
    const end = above + heights.get(row)!;
    while (next < drawn.length && drawn[next].top < above - 1) next++;
    const cell = free.get(row);
    if (cell && next < drawn.length && drawn[next].top + hwpUnitToPx(drawn[next].box.height) <= end + 1) taken.set(cell, drawn[next++].box);
    above = end;
  }
  if (taken.size === 0) return p;
  const moved = new Set<HwpControl>(taken.values());
  const cells = table.cells.map((cell) => {
    const box = taken.get(cell);
    if (!box) return cell;
    const control: HwpShape = { ...box, placement: 'inline', position: undefined };
    return { ...cell, paragraphs: [{ ...cell.paragraphs[0], inlines: [{ kind: 'control' as const, control }] }] };
  });
  return {
    ...p,
    inlines: p.inlines.filter((i) => i.kind !== 'control' || !moved.has(i.control))
      .map((i) => (i.kind === 'control' && i.control === table ? { ...i, control: { ...table, cells } } : i)),
  };
}
