import type { ClientBox } from './text-box-editor';

/** Result of `SlidesEditor.getTextEditRects`. */
export interface TextEditRects {
  box: ClientBox;
  /** Null when the caret has no position (a box that has not laid out). */
  caret: ClientBox | null;
}

/** Shift that puts `[lo, hi]` inside `[min, max]`; the start wins if it is longer. */
function shiftInto(lo: number, hi: number, min: number, max: number): number {
  if (lo < min || hi - lo > max - min) return min - lo;
  return hi > max ? max - hi : 0;
}

/**
 * How far to move the content (px, positive right and down) so the text
 * being edited shows inside `view`, with `margin` around it. On each axis the
 * whole box is brought in when it fits, otherwise just the caret. Zero on an
 * axis that needs no move. Add it to a board viewport's `panX` / `panY`, or
 * subtract it from a scroller's `scrollLeft` / `scrollTop`.
 */
export function textEditRevealDelta(
  rects: TextEditRects,
  view: ClientBox,
  margin = 16,
): { dx: number; dy: number } {
  const { box } = rects;
  const caret = rects.caret ?? box;
  const axis = (
    boxLo: number, boxHi: number, caretLo: number, caretHi: number, lo: number, hi: number,
  ): number => {
    const min = lo + margin;
    const max = hi - margin;
    return boxHi - boxLo <= max - min
      ? shiftInto(boxLo, boxHi, min, max)
      : shiftInto(caretLo, caretHi, min, max);
  };
  return {
    dx: axis(box.left, box.right, caret.left, caret.right, view.left, view.right),
    dy: axis(box.top, box.bottom, caret.top, caret.bottom, view.top, view.bottom),
  };
}
