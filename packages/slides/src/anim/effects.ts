import type { AnimEffect, AnimDirection, ObjectAnimation } from '../model/element';
import { motionPathPoint } from './motion-path';
import { animationPreset, SIDE } from './presets';
import { type AnimClip, type AnimState, IDENTITY } from './state';

type Opts = {
  progress: number;
  phase: 'before' | 'active' | 'after';
  direction?: AnimDirection;
  slideW: number;
  slideH: number;
};

function offset(
  dir: AnimDirection | undefined,
  w: number,
  h: number,
): { dx: number; dy: number } {
  switch (dir) {
    case 'right':
      return { dx: w, dy: 0 };
    case 'up':
      return { dx: 0, dy: -h };
    case 'down':
      return { dx: 0, dy: h };
    default:
      return { dx: -w, dy: 0 };
  }
}

export function sampleEffect(effect: AnimEffect, o: Opts): AnimState {
  const p = o.progress;
  switch (effect) {
    case 'appear':
      return { ...IDENTITY, hidden: o.phase === 'before' };
    case 'disappear':
      return { ...IDENTITY, hidden: o.phase === 'after' };
    case 'fadeIn':
      return { ...IDENTITY, opacity: p, hidden: o.phase === 'before' };
    case 'fadeOut':
      return { ...IDENTITY, opacity: 1 - p, hidden: o.phase === 'after' };
    case 'flyIn': {
      const { dx, dy } = offset(o.direction, o.slideW, o.slideH);
      return {
        ...IDENTITY,
        dx: dx * (1 - p),
        dy: dy * (1 - p),
        opacity: p,
        hidden: o.phase === 'before',
      };
    }
    case 'flyOut': {
      const { dx, dy } = offset(o.direction, o.slideW, o.slideH);
      return {
        ...IDENTITY,
        dx: dx * p,
        dy: dy * p,
        opacity: 1 - p,
        hidden: o.phase === 'after',
      };
    }
    case 'zoomIn':
      return {
        ...IDENTITY,
        scale: 0.3 + 0.7 * p,
        opacity: p,
        hidden: o.phase === 'before',
      };
    case 'zoomOut':
      return {
        ...IDENTITY,
        scale: 1 - 0.7 * p,
        opacity: 1 - p,
        hidden: o.phase === 'after',
      };
    case 'spin':
      return {
        ...IDENTITY,
        rotation: p * 2 * Math.PI,
        hidden: o.phase === 'before',
      };
    case 'pulse':
      return { ...IDENTITY, scale: 1 + 0.2 * Math.sin(p * Math.PI) };
    case 'grow':
      return { ...IDENTITY, scale: 1 + 0.3 * p };
    default:
      // An effect a newer client stored.
      return IDENTITY;
  }
}

/** How far a float moves, in slide heights: PowerPoint's own `#ppt_y+.1`. */
const FLOAT_TRAVEL = 0.1;

/** `presetSubtype` of a split: which way it cuts and whether it closes in. */
const SPLITS = new Map<number | undefined, { axis: 'x' | 'y'; inward: boolean }>([
  [21, { axis: 'x', inward: true }],
  [37, { axis: 'x', inward: false }],
  [26, { axis: 'y', inward: true }],
  [42, { axis: 'y', inward: false }],
]);

/** What an entrance has uncovered after the share `p`; an exit covers the same. */
function wipeClip(
  { motion, subtype }: { motion: 'wipe' | 'split'; subtype?: number },
  p: number,
  exit: boolean,
): AnimClip {
  const [lo, hi] = [-Infinity, Infinity];
  const split = SPLITS.get(subtype) ?? { axis: 'x', inward: true };
  const axis =
    motion === 'split' ? split.axis : subtype === SIDE.top || subtype === SIDE.bottom ? 'y' : 'x';
  // The covered band, from one edge to the other.
  let from = p;
  let to = hi;
  if (motion === 'split') {
    [from, to] = split.inward ? [p / 2, 1 - p / 2] : [0.5 - p / 2, 0.5 + p / 2];
    // Outward, that is the uncovered one.
    if (split.inward === exit) return { axis, spans: [[from, to]] };
    return { axis, spans: [[lo, from], [to, hi]] };
  }
  if (subtype === SIDE.bottom || subtype === SIDE.right) [from, to] = [lo, 1 - p];
  if (exit) return { axis, spans: [[from, to]] };
  return { axis, spans: [from === lo ? [to, hi] : [lo, from]] };
}

/** The state of `anim`'s target: its PowerPoint preset if it is one, else its effect. */
export function sampleAnimation(
  anim: Pick<ObjectAnimation, 'effect' | 'direction' | 'pptxPreset' | 'motionPath'>,
  o: Omit<Opts, 'direction'>,
): AnimState {
  const preset = animationPreset(anim);
  if (!preset) return sampleEffect(anim.effect, { ...o, direction: anim.direction });
  const { motion, category, ref } = preset;
  const p = o.progress;
  const exit = category === 'exit';
  const hidden = o.phase === (exit ? 'after' : 'before');
  // How far away from its place the element is.
  const away = exit ? p : 1 - p;
  switch (motion) {
    case 'wipe':
    case 'split': {
      if (o.phase !== 'active') return { ...IDENTITY, hidden };
      return { ...IDENTITY, hidden, clips: [wipeClip({ motion, subtype: ref.subtype }, p, exit)] };
    }
    case 'float':
      return {
        ...IDENTITY,
        dy: (ref.id === 47 ? -1 : 1) * FLOAT_TRAVEL * o.slideH * away,
        opacity: 1 - away,
        hidden,
      };
    case 'fly': {
      const sides = ref.subtype ?? SIDE.left;
      const from = (a: number, b: number): number => (sides & a ? -1 : sides & b ? 1 : 0);
      const [x, y] = [from(SIDE.left, SIDE.right), from(SIDE.top, SIDE.bottom)];
      if (!x || !y) return sampleEffect(preset.effect, { ...o, direction: preset.direction });
      return { ...IDENTITY, dx: x * o.slideW * away, dy: y * o.slideH * away, opacity: 1 - away, hidden };
    }
    case 'spin':
      return { ...IDENTITY, rotation: p * 2 * Math.PI };
    case 'path': {
      const at = motionPathPoint(anim.motionPath, o.phase === 'before' ? 0 : p);
      return at && o.phase !== 'before'
        ? { ...IDENTITY, dx: at.x * o.slideW, dy: at.y * o.slideH }
        : IDENTITY;
    }
    case 'none':
      return IDENTITY;
    case 'effect':
      return sampleEffect(preset.effect, { ...o, direction: anim.direction });
  }
}
