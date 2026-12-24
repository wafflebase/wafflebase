/**
 * Bands of an element that show while a wipe runs, across its box: 0 is the
 * left (`x`) or top (`y`) side, 1 the other. Infinite ends let what paints
 * past the box, like an outline, through.
 */
export type AnimClip = { axis: 'x' | 'y'; spans: ReadonlyArray<readonly [from: number, to: number]> };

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
};

export const IDENTITY: AnimState = {
  opacity: 1,
  scale: 1,
  dx: 0,
  dy: 0,
  rotation: 0,
  hidden: false,
};

export function composeAnimStates(states: AnimState[]): AnimState {
  const byParagraph = new Map<number, AnimState[]>();
  for (const { paragraphs } of states) {
    for (const [i, s] of paragraphs ?? []) byParagraph.set(i, [...(byParagraph.get(i) ?? []), s]);
  }
  const clips = states.flatMap((s) => s.clips ?? []);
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
  if (clips.length > 0) out.clips = clips;
  if (byParagraph.size > 0) {
    out.paragraphs = new Map([...byParagraph].map(([i, list]) => [i, composeAnimStates(list)]));
  }
  return out;
}
