import type { SlideTransition } from '../model/presentation';

export type CrossPaint = {
  prevAlpha: number;
  nextAlpha: number;
  prevDx: number;
  nextDx: number;
  prevDy: number;
  nextDy: number;
  clipNext?: { x: number; y: number; w: number; h: number };
};

/** Which way each side lies from the middle of the slide. */
const FROM = new Map<string, readonly [x: number, y: number]>([
  ['left', [-1, 0]],
  ['right', [1, 0]],
  ['up', [0, -1]],
  ['down', [0, 1]],
]);

/** `setTimeout` takes no more, and would fire at once. */
const MAX_ADVANCE_MS = 0x7fffffff;

/** How long after it settles a slide goes on by itself; `undefined` ⇒ it waits. */
export function autoAdvanceMs(t: SlideTransition | undefined): number | undefined {
  const ms = t?.advanceAfterMs;
  return typeof ms === 'number' && ms >= 0 ? Math.min(ms, MAX_ADVANCE_MS) : undefined;
}

export function sampleTransition(
  t: SlideTransition,
  progress: number,
  size: { w: number; h: number }
): CrossPaint {
  const p = Math.max(0, Math.min(1, progress));
  const base: CrossPaint = {
    prevAlpha: 1,
    nextAlpha: 1,
    prevDx: 0,
    nextDx: 0,
    prevDy: 0,
    nextDy: 0,
  };

  switch (t.type) {
    case 'none':
      return { ...base, prevAlpha: 1 - p, nextAlpha: 1 };
    case 'fade':
    case 'dissolve':
    case 'flip': // approximated as fade
    case 'cube': // approximated as fade
      return { ...base, prevAlpha: 1 - p, nextAlpha: p };
    case 'push':
    case 'slide': {
      // `direction` is the side the next slide comes from; the right by default.
      const [x, y] = FROM.get(t.direction ?? 'right') ?? [1, 0];
      return {
        ...base,
        prevDx: -x * size.w * p + 0,
        prevDy: -y * size.h * p + 0,
        nextDx: x * size.w * (1 - p) + 0,
        nextDy: y * size.h * (1 - p) + 0,
      };
    }
    case 'wipe': {
      // The side the next slide is uncovered from; the left by default.
      const [x, y] = FROM.get(t.direction ?? 'left') ?? [-1, 0];
      const w = x ? size.w * p : size.w;
      const h = y ? size.h * p : size.h;
      return {
        ...base,
        clipNext: { x: x > 0 ? size.w - w : 0, y: y > 0 ? size.h - h : 0, w, h },
      };
    }
    default:
      // A type a newer client stored: a cut.
      return { ...base, prevAlpha: 0 };
  }
}
