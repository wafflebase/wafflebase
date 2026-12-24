/**
 * Morph (`<p159:morph>`): objects that are on both slides go from where they
 * were to where they are, the others fade. Both slides are painted with every
 * matched object part-way, and the two pictures are blended. What looks the
 * same stays as it is that way, and a color changes along a straight line.
 */

import type { Element, Frame } from '../model/element';
import type { Slide } from '../model/presentation';
import type { Block } from '@wafflebase/docs';
import type { Rect } from '@wafflebase/core/geometry';
import { paragraphText, textUnits, type TextUnit } from '../model/text-units';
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

/** Most words or letters that move on their own, both slides together. */
const MAX_MORPH_PIECES = 800;

type SideName = 'prev' | 'next';
/** Where a word is, from the middle of its object and along its sides. */
type Place = { x: number; y: number; w: number; h: number };
type Unit = { paragraph: number; index: number; text: string };

/** The words or letters that objects on both slides have in common. */
export interface MorphText {
  /** `states` that also note where each word is, as they are painted. */
  measured(side: SideName, states: ReadonlyMap<string, AnimState>): ReadonlyMap<string, AnimState>;
  /**
   * What puts the words of `el`, painted in the box `painted`, where they are
   * after the share `p`, when the object itself is in `at`.
   */
  at(side: SideName, el: Element, painted: Frame, at: Frame, p: number): AnimState | undefined;
}

/** The text of an object that stands upright and flat in its box. */
function flatText(el: Element): readonly Block[] {
  const body = el.type === 'text' ? el.data : el.type === 'shape' ? el.data.text : undefined;
  return !body || body.direction || body.warp || !Array.isArray(body.blocks) ? [] : body.blocks;
}

function unitsOf(el: Element, by: TextUnit): Unit[] {
  return flatText(el).flatMap((block, paragraph) => {
    const text = paragraphText(block);
    return textUnits(text, by).map(([from, to], index) => ({ paragraph, index, text: text.slice(from, to) }));
  });
}

const unitKey = (paragraph: number, index: number): string => `${paragraph}:${index}`;

/** Every unit of `to` with the first one of `from` that says the same and is not taken. */
function matchUnits(from: readonly Unit[], to: readonly Unit[]): Array<[from: string, to: string]> {
  const free = new Map<string, Unit[]>();
  for (const unit of [...from].reverse()) {
    const same = free.get(unit.text);
    if (same) same.push(unit);
    else free.set(unit.text, [unit]);
  }
  return to.flatMap((unit): Array<[string, string]> => {
    const same = free.get(unit.text)?.pop();
    return same ? [[unitKey(same.paragraph, same.index), unitKey(unit.paragraph, unit.index)]] : [];
  });
}

/** The state of an object whose text is moved by `of`, unit by unit. */
function unitState(paragraphs: number, by: TextUnit, of: (key: string) => AnimState): AnimState {
  const states = Array.from({ length: paragraphs }, (_, p): [number, AnimState] => [
    p,
    { ...IDENTITY, units: [{ by, at: (i) => of(unitKey(p, i)) }] },
  ]);
  return { ...IDENTITY, paragraphs: new Map(states) };
}

/**
 * For Morph by word or by character: equal words of a matched pair go from one
 * place to the other, the rest fades. Text past the bound, in groups and
 * tables, and text that is bent or on its side moves with its object.
 */
export function morphText(pairs: readonly MorphPair[], option: string | undefined): MorphText | undefined {
  const by = option === 'byWord' ? 'word' : option === 'byChar' ? 'letter' : undefined;
  if (!by) return undefined;
  interface Side { paragraphs: number; partner: Map<string, string>; places: Map<string, Place>; other: Map<string, Place> }
  const sides: Record<SideName, Map<string, Side>> = { prev: new Map(), next: new Map() };
  let left = MAX_MORPH_PIECES;
  for (const { from, to } of pairs) {
    const units = [unitsOf(from, by), unitsOf(to, by)];
    const matches = units[0].length + units[1].length > left ? [] : matchUnits(units[0], units[1]);
    if (matches.length === 0) continue;
    left -= units[0].length + units[1].length;
    const [a, b] = [new Map<string, Place>(), new Map<string, Place>()];
    sides.prev.set(from.id, { paragraphs: flatText(from).length, partner: new Map(matches), places: a, other: b });
    sides.next.set(to.id, {
      paragraphs: flatText(to).length, partner: new Map(matches.map(([x, y]) => [y, x])), places: b, other: a,
    });
  }
  if (sides.next.size === 0) return undefined;

  const placeIn = (box: Rect, frame: Frame): Place => ({
    x: box.x + box.w / 2 - frame.x - frame.w / 2,
    y: box.y + box.h / 2 - frame.y - frame.h / 2,
    w: box.w,
    h: box.h,
  });
  const sideState = (side: Side, of: (key: string, box: Rect) => AnimState): AnimState =>
    unitState(side.paragraphs, by, (key) => ({ ...IDENTITY, atBox: [(box) => of(key, box)] }));

  return {
    measured(name, states) {
      const out = new Map(states);
      const frames = new Map(pairs.flatMap(({ from, to }) => [[from.id, from.frame], [to.id, to.frame]]));
      for (const [id, side] of sides[name]) {
        const frame = frames.get(id)!;
        const noting = sideState(side, (key, box) => {
          // The first line of a word that is broken counts.
          if (!side.places.has(key)) side.places.set(key, placeIn(box, frame));
          return IDENTITY;
        });
        out.set(id, composeAnimStates([...(states.has(id) ? [states.get(id)!] : []), noting]));
      }
      return out;
    },
    at(name, el, painted, at, p) {
      const side = sides[name].get(el.id);
      if (!side) return undefined;
      // What the object is stretched by, its words are not.
      const [sx, sy] = [painted.w > 0 ? at.w / painted.w : 1, painted.h > 0 ? at.h / painted.h : 1];
      return sideState(side, (key, box) => {
        const [own, other] = [side.places.get(key), side.other.get(side.partner.get(key) ?? '')];
        if (!own || !other || !(sx > 0 && sy > 0 && box.w > 0 && box.h > 0)) return IDENTITY;
        const [from, to] = name === 'prev' ? [own, other] : [other, own];
        const now = placeIn(box, painted);
        const size = [lerp(from.w, to.w, p) / own.w, lerp(from.h, to.h, p) / own.h] as const;
        return {
          ...IDENTITY,
          dx: lerp(from.x, to.x, p) / sx - now.x,
          dy: lerp(from.y, to.y, p) / sy - now.y,
          stretch: [size[0] / sx, size[1] / sy],
        };
      });
    },
  };
}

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
  text?: MorphText,
): { prev: MorphSide; next: MorphSide } {
  const side = (name: 'prev' | 'next', { slide, states }: MorphSide, of: (pair: MorphPair) => Element): MorphSide => {
    const frames = new Map(pairs.map((pair) => [of(pair).id, frameAt(pair.from.frame, pair.to.frame, p)]));
    const outStates = new Map(states);
    const elements = slide.elements.map((el): Element => {
      const at = frames.get(el.id);
      if (!at) return el;
      const resized = isResized(el);
      const words = text?.at(name, el, resized ? el.frame : at, at, p);
      const other = [...(states.has(el.id) ? [states.get(el.id)!] : []), ...(words ? [words] : [])];
      if (!resized && words) outStates.set(el.id, composeAnimStates(other));
      if (!resized) return { ...el, frame: { ...el.frame, ...at, flipH: el.frame.flipH, flipV: el.frame.flipV } } as Element;
      outStates.set(el.id, composeAnimStates([...other, moved(el.frame, at)]));
      return el;
    });
    return { slide: { ...slide, elements }, states: outStates };
  };
  return { prev: side('prev', prev, (pair) => pair.from), next: side('next', next, (pair) => pair.to) };
}
