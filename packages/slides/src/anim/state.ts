import type { Rect } from '@wafflebase/core/geometry';
import type { Rgb, Theme } from '../model/theme';
import type { Region } from './reveal';

/**
 * Bands of an element that show while a wipe runs, across its box: 0 is the
 * left (`x`) or top (`y`) side, 1 the other. Infinite ends let what paints
 * past the box, like an outline, through.
 */
export type AnimClip = { axis: 'x' | 'y'; spans: ReadonlyArray<readonly [from: number, to: number]> };

/** One of an object's colors on its way to another. */
export interface Recolor {
  part: 'fill' | 'line' | 'text' | 'all';
  mix: (base: Rgb, theme: Theme) => Rgb;
}

/** How an object is drawn, as opposed to where. */
export interface AnimLook {
  colors?: readonly Recolor[];
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /** `false` leaves the fill or the outline away. */
  fill?: boolean;
  line?: boolean;
  /** Factor on the size of the text. */
  fontSize?: number;
}

/** States of the single words or letters of a paragraph. */
export interface AnimUnits {
  by: 'word' | 'letter';
  at: (index: number) => AnimState;
}

export type AnimState = {
  opacity: number;
  scale: number;
  dx: number;
  dy: number;
  rotation: number;
  hidden: boolean;
  /** Every one applies. Absent ⇒ all of the element shows. */
  clips?: readonly AnimClip[];
  /** States of single paragraphs of the element's text, on top of its own. */
  paragraphs?: ReadonlyMap<number, AnimState>;
  /** On top of `scale`, along either side of the box. */
  stretch?: readonly [x: number, y: number];
  /** Horizontal shear, as a share of the height. */
  shear?: number;
  /** What shows of the object, in its own box; every one applies. */
  masks?: readonly Region[];
  /** Shows only inside the box it stands in when nothing moves it. */
  window?: true;
  look?: AnimLook;
  /** The rest of the state, which depends on the box of the object on the slide. */
  atBox?: ReadonlyArray<(box: Rect) => AnimState>;
  /** Only on the state of a paragraph; every one applies. */
  units?: readonly AnimUnits[];
};

export const IDENTITY: AnimState = {
  opacity: 1,
  scale: 1,
  dx: 0,
  dy: 0,
  rotation: 0,
  hidden: false,
};

function composeLooks(looks: AnimLook[]): AnimLook {
  const colors = looks.flatMap((l) => l.colors ?? []);
  const fontSize = looks.reduce((size, l) => size * (l.fontSize ?? 1), 1);
  return {
    ...Object.assign({}, ...looks),
    ...(colors.length > 0 && { colors }),
    ...(fontSize !== 1 && { fontSize }),
  };
}

export function composeAnimStates(states: AnimState[]): AnimState {
  if (states.length === 1) return states[0];
  const byParagraph = new Map<number, AnimState[]>();
  for (const { paragraphs } of states) {
    for (const [i, s] of paragraphs ?? []) byParagraph.set(i, [...(byParagraph.get(i) ?? []), s]);
  }
  const out = states.reduce(
    (acc, s) => ({
      opacity: acc.opacity * s.opacity,
      scale: acc.scale * s.scale,
      dx: acc.dx + s.dx,
      dy: acc.dy + s.dy,
      rotation: acc.rotation + s.rotation,
      hidden: acc.hidden || s.hidden,
    }),
    { ...IDENTITY },
  );
  const clips = states.flatMap((s) => s.clips ?? []);
  if (clips.length > 0) out.clips = clips;
  if (byParagraph.size > 0) {
    out.paragraphs = new Map([...byParagraph].map(([i, list]) => [i, composeAnimStates(list)]));
  }
  const stretched = states.flatMap((s) => (s.stretch ? [s.stretch] : []));
  if (stretched.length > 0) out.stretch = stretched.reduce(([x, y], [sx, sy]) => [x * sx, y * sy], [1, 1] as const);
  const shear = states.reduce((sum, s) => sum + (s.shear ?? 0), 0);
  if (shear !== 0) out.shear = shear;
  const masks = states.flatMap((s) => s.masks ?? []);
  if (masks.length > 0) out.masks = masks;
  if (states.some((s) => s.window)) out.window = true;
  const looks = states.flatMap((s) => s.look ?? []);
  if (looks.length > 0) out.look = composeLooks(looks);
  const atBox = states.flatMap((s) => s.atBox ?? []);
  if (atBox.length > 0) out.atBox = atBox;
  const units = states.flatMap((s) => s.units ?? []);
  if (units.length > 0) out.units = units;
  return out;
}

/** `state` of an object in `box`, in slide coordinates, with nothing left open. */
export function stateInBox(state: AnimState, box: Rect): AnimState {
  if (!state.atBox) return state;
  const { atBox, ...rest } = state;
  return composeAnimStates([rest, ...atBox.map((of) => of(box))]);
}

/** `state` for boxes that are given relative to the point (`x`, `y`) of the slide. */
export function relativeTo(state: AnimState, x: number, y: number): AnimState {
  if (!state.atBox && !state.units) return state;
  return {
    ...state,
    ...(state.atBox && {
      atBox: state.atBox.map((of) => (box: Rect) => of({ ...box, x: box.x + x, y: box.y + y })),
    }),
    ...(state.units && {
      units: state.units.map((u) => ({ ...u, at: (i: number) => relativeTo(u.at(i), x, y) })),
    }),
  };
}
