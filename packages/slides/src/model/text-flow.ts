import { SLIDES_LAYOUT_OPTIONS, type LayoutOptions } from '@wafflebase/docs';
import type { Frame, TextBody, TextDirection } from './element';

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
    rotation: frame.rotation + (direction === 'vert' ? Math.PI / 2 : -Math.PI / 2),
  };
}

/** Map a rect from the flow box's own coordinates back into `box`'s space. */
export function flowRectToBox(rect: Rect, box: Rect, direction: TextDirection | undefined): Rect {
  switch (direction) {
    case 'vert':
      return { x: box.x + box.w - rect.y - rect.h, y: box.y + rect.x, w: rect.h, h: rect.w };
    case 'vert270':
      return { x: box.x + rect.y, y: box.y + box.h - rect.x - rect.w, w: rect.h, h: rect.w };
    default:
      return { ...rect, x: box.x + rect.x, y: box.y + rect.y };
  }
}

/** Layout options every slides text body is laid out with, plus its own. */
export function textLayoutOptions(body: Pick<TextBody, 'wrap'>): LayoutOptions {
  return body.wrap ? { ...SLIDES_LAYOUT_OPTIONS, wrap: body.wrap } : SLIDES_LAYOUT_OPTIONS;
}
