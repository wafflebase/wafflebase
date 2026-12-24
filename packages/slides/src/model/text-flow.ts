import { SLIDES_LAYOUT_OPTIONS, type LayoutOptions } from '@wafflebase/docs';
import type { Frame, TextBody, TextDirection, VerticalAnchorMode } from './element';

type Rect = Pick<Frame, 'x' | 'y' | 'w' | 'h'>;

/**
 * The box text is laid out in: `frame` itself for horizontal text, else a box
 * with the sides swapped, turned about the same centre so it covers `frame`
 * exactly. The renderer paints through it and the in-place editor mounts on
 * it, so both put every glyph in the same place.
 */
export function textFlowFrame(frame: Frame, direction: TextDirection | undefined): Frame {
  if (!direction) return frame;
  return {
    x: frame.x + (frame.w - frame.h) / 2,
    y: frame.y + (frame.h - frame.w) / 2,
    w: frame.h,
    h: frame.w,
    rotation: frame.rotation + (direction === 'vert270' ? -Math.PI / 2 : Math.PI / 2),
  };
}

/** Map a rect from the flow box's own coordinates back into `box`'s space. */
export function flowRectToBox(rect: Rect, box: Rect, direction: TextDirection | undefined): Rect {
  if (!direction) return { ...rect, x: box.x + rect.x, y: box.y + rect.y };
  if (direction === 'vert270') {
    return { x: box.x + rect.y, y: box.y + box.h - rect.x - rect.w, w: rect.h, h: rect.w };
  }
  return { x: box.x + box.w - rect.y - rect.h, y: box.y + rect.x, w: rect.h, h: rect.w };
}

/** Kinds whose columns run left to right, so up the flow box. */
function columnsFromLeft(direction: TextDirection | undefined): boolean {
  return direction === 'mongolianVert' || direction === 'wordArtVert';
}

/**
 * The side of the flow box a turned body's `verticalAnchor` means. Its top is
 * where the first column starts; for the kinds whose columns run left to right
 * that is the left edge of the shape, the *bottom* of the flow box.
 */
export function flowAnchor(
  anchor: VerticalAnchorMode,
  direction: TextDirection | undefined,
): VerticalAnchorMode {
  if (!columnsFromLeft(direction)) return anchor;
  return anchor === 'top' ? 'bottom' : anchor === 'bottom' ? 'top' : 'middle';
}

function uprightGlyphs(direction: TextDirection | undefined): LayoutOptions['vertical'] {
  switch (direction) {
    case 'eaVert':
    case 'mongolianVert':
      return 'mixed';
    case 'wordArtVert':
    case 'wordArtVertRtl':
      return 'upright';
    default:
      return undefined;
  }
}

/** Layout options every slides text body is laid out with, plus its own. */
export function textLayoutOptions(body: Pick<TextBody, 'wrap' | 'direction'>): LayoutOptions {
  const vertical = uprightGlyphs(body.direction);
  if (!body.wrap && !vertical) return SLIDES_LAYOUT_OPTIONS;
  return {
    ...SLIDES_LAYOUT_OPTIONS,
    ...(body.wrap && { wrap: body.wrap }),
    ...(vertical && { vertical }),
    ...(columnsFromLeft(body.direction) && { reverseLines: true }),
  };
}
