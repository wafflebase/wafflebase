/**
 * Morph (`<p159:morph>`): objects that are on both slides go from where they
 * were to where they are, the others fade. Both slides are painted with every
 * matched object part-way, and the two pictures are blended. What looks the
 * same stays as it is that way, and a color changes along a straight line.
 */

import type { Element, Frame } from '../model/element';
import type { Slide } from '../model/presentation';
import { applyEasing } from './easing';
import { IDENTITY, composeAnimStates, type AnimState } from './state';

/** Two frames of the same object, on the slide left and on the slide shown. */
export interface MorphPair {
  from: Element;
  to: Element;
}

const keyOf = (el: Element): string | undefined => (typeof el.morphKey === 'string' && el.morphKey ? el.morphKey : undefined);

/** Free lines have no frame of their own; they fade. */
const canMove = (el: Element): boolean => !!el.frame && el.type !== 'connector';

/**
 * The objects of `next` that `prev` has as well: by the key a file gave them (a
 * name that starts with `!!`, or the object's own id), each used once, and of
 * the same kind unless it was named on purpose.
 */
export function morphPairs(prev: readonly Element[], next: readonly Element[]): MorphPair[] {
  const byKey = new Map<string, Element>();
  for (const el of prev) {
    const key = keyOf(el);
    if (key && canMove(el) && !byKey.has(key)) byKey.set(key, el);
  }
  return next.flatMap((to) => {
    const key = keyOf(to);
    const from = key ? byKey.get(key) : undefined;
    if (!key || !from || !canMove(to)) return [];
    if (from.type !== to.type && !key.startsWith('!!')) return [];
    byKey.delete(key);
    return [{ from, to }];
  });
}

const lerp = (a: number, b: number, p: number): number => a + (b - a) * p;

/** The shorter way round. */
function between(a: number, b: number, p: number): number {
  const turn = 2 * Math.PI;
  const way = (((b - a) % turn) + 1.5 * turn) % turn - turn / 2;
  return a + way * p;
}

function frameAt(from: Frame, to: Frame, p: number): Frame {
  return {
    ...to,
    x: lerp(from.x, to.x, p),
    y: lerp(from.y, to.y, p),
    w: lerp(from.w, to.w, p),
    h: lerp(from.h, to.h, p),
    rotation: between(from.rotation ?? 0, to.rotation ?? 0, p),
  };
}

/**
 * What puts an object painted in `own` where it is in `at`. Text and all it
 * holds is resized with it instead of being laid out again.
 */
function moved(own: Frame, at: Frame): AnimState {
  return {
    ...IDENTITY,
    dx: at.x + at.w / 2 - own.x - own.w / 2,
    dy: at.y + at.h / 2 - own.y - own.h / 2,
    rotation: at.rotation - (own.rotation ?? 0),
    stretch: [own.w > 0 ? at.w / own.w : 1, own.h > 0 ? at.h / own.h : 1],
  };
}

/** How far the blend between the two pictures is. */
export function morphShare(progress: number): number {
  return applyEasing('easeInOut', progress);
}

/** Text would break elsewhere in a box of another size, and a group holds more than one box. */
const isResized = (el: Element): boolean =>
  !el.frame.rotation && (el.type === 'group' || el.type === 'text' || el.type === 'table' || (el.type === 'shape' && !!el.data.text));

export interface MorphSide {
  slide: Slide;
  states: ReadonlyMap<string, AnimState>;
}

/** Both slides with every matched object where it is after the share `p`. */
export function morphFrame(
  pairs: readonly MorphPair[],
  p: number,
  prev: MorphSide,
  next: MorphSide,
): { prev: MorphSide; next: MorphSide } {
  const side = ({ slide, states }: MorphSide, of: (pair: MorphPair) => Element): MorphSide => {
    const frames = new Map(pairs.map((pair) => [of(pair).id, frameAt(pair.from.frame, pair.to.frame, p)]));
    const outStates = new Map(states);
    const elements = slide.elements.map((el): Element => {
      const at = frames.get(el.id);
      if (!at) return el;
      if (!isResized(el)) return { ...el, frame: { ...el.frame, ...at, flipH: el.frame.flipH, flipV: el.frame.flipV } } as Element;
      const other = states.get(el.id);
      const state = moved(el.frame, at);
      outStates.set(el.id, other ? composeAnimStates([other, state]) : state);
      return el;
    });
    return { slide: { ...slide, elements }, states: outStates };
  };
  return { prev: side(prev, (pair) => pair.from), next: side(next, (pair) => pair.to) };
}
