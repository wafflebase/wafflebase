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
import type { HwpControl, HwpObjectPosition, HwpParagraph, HwpPlacement } from './ir.js';

/** Least room (px) beside an object for Hangul to set text in: it did so in 23, not in 9. */
const MIN_BESIDE = 16;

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

/** `left` is where the object starts in text `width` px wide, and `next` the paragraph after its own. */
export function layerOf(
  object: HwpObjectBox, left: number, width: number, own: HwpParagraph, next: HwpParagraph | undefined, hasText: boolean,
): ObjectLayer {
  const { position: pos, placement } = object;
  if (placement === 'inline' || !pos?.wrap) return 'text';
  if (pos.wrap === 'front' || pos.wrap === 'behind' || pos.vertRelTo !== 'para') return 'over';
  // A line drawn across the text keeps nothing clear.
  if (pos.wrap === 'topBottom') return hwpUnitToPx(object.height ?? 0) < 1 ? 'over' : 'block';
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
