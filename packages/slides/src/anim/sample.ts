import type { ScheduledAnim, Step } from './timeline';
import { timingRate } from './timeline';
import { animationTiming, withEasing, type Timing } from './behaviors';
import { applyEasing } from './easing';
import { sampleAnimation } from './effects';
import { playTiming, type EffectClock } from './play';
import { composeAnimStates, IDENTITY, type AnimState } from './state';

/** More ms than a slide is shown for: what waited for the last click has long finished. */
const LONG_AGO = 1e9;
/** Makes up for what scaling a time loses, so that an effect that is over ends. */
const EPSILON_MS = 1e-6;

type Size = { w: number; h: number };

export function stepDurationMs(step: Step): number {
  return step.items.reduce((m, it) => Math.max(m, it.endAtMs), 0);
}

/** Every paragraph of the text with a state for each of its words or letters. */
function throughUnits(
  timing: Timing & { iterate: NonNullable<Timing['iterate']> },
  it: ScheduledAnim & { units: readonly number[] },
  clock: EffectClock,
  slide: Size,
  entrance: boolean,
): AnimState {
  const { iterate } = timing;
  const chosen = it.units.map((count, i) => (it.paragraph === undefined || it.paragraph === i ? count : 0));
  const total = chosen.reduce((a, b) => a + b, 0);
  let before = 0;
  const paragraphs = new Map<number, AnimState>();
  for (const [i, count] of chosen.entries()) {
    if (count === 0) continue;
    const first = before;
    const at = (index: number): AnimState => {
      const n = first + Math.min(index, count - 1);
      return playTiming(timing, clock, slide, entrance, iterate.backwards ? total - 1 - n : n);
    };
    paragraphs.set(i, { ...IDENTITY, units: [{ by: iterate.by, at }] });
    before += count;
  }
  // What the text stands on has no letters: it is there as soon as they come.
  const hidden = it.paragraph === undefined && entrance && clock.elapsedMs < 0;
  return { ...IDENTITY, hidden, paragraphs };
}

function sampleItem(it: ScheduledAnim, elapsedMs: number, slide: Size, sinceNextMs: number | undefined): AnimState {
  const { anim, paragraph } = it;
  const ofParagraph = (s: AnimState): AnimState =>
    paragraph === undefined ? s : { ...IDENTITY, paragraphs: new Map([[paragraph, s]]) };
  const written = animationTiming(anim);
  if (written) {
    const timing = withEasing(written, anim.easing);
    const rate = timingRate(anim, timing.of.durationMs) || 1e-6;
    const clock = {
      elapsedMs: (elapsedMs - it.startAtMs) / rate + EPSILON_MS,
      ...(sinceNextMs !== undefined && { sinceNextMs }),
    };
    const entrance = anim.category === 'entrance';
    if (timing.iterate && it.units?.some((n) => n > 0)) {
      const { iterate } = timing;
      return throughUnits({ ...timing, iterate }, { ...it, units: it.units }, clock, slide, entrance);
    }
    return ofParagraph(playTiming(timing, clock, slide, entrance));
  }
  const dur = it.endAtMs - it.startAtMs;
  let phase: 'before' | 'active' | 'after';
  let progress: number;
  if (elapsedMs < it.startAtMs) { phase = 'before'; progress = 0; }
  else if (elapsedMs >= it.endAtMs) { phase = 'after'; progress = 1; }
  else { phase = 'active'; progress = dur > 0 ? (elapsedMs - it.startAtMs) / dur : 1; }
  const eased = applyEasing(anim.easing, progress);
  return ofParagraph(sampleAnimation(anim, { progress: eased, phase, slideW: slide.w, slideH: slide.h }));
}

/** A step and where it is. */
export interface SampledStep {
  step: Step;
  /** Negative before it began. */
  elapsedMs: number;
  /** Since the step after it began; absent until then. */
  sinceNextMs?: number;
  /** Counts the steps in the order they began: the last to show or hide an object wins. */
  order?: number;
}

/**
 * The state of every element after `steps`.
 *
 * What moves or colors an element adds up. Whether it is there does not: of the
 * effects that show or take away the same thing, the last one that began says,
 * and before any has, the first one does.
 */
export function sampleSteps(steps: readonly SampledStep[], slide: Size): Map<string, AnimState> {
  const byEl = new Map<string, AnimState[]>();
  const shows = new Map<string, { id: string; state: AnimState; began: number }>();
  for (const { step, elapsedMs, sinceNextMs, order = 0 } of steps) {
    for (const it of step.items) {
      const { elementId: id, category } = it.anim;
      const states = byEl.get(id) ?? [];
      byEl.set(id, states);
      const state = sampleItem(it, elapsedMs, slide, sinceNextMs);
      if (category !== 'entrance' && category !== 'exit') {
        states.push(state);
        continue;
      }
      const began = elapsedMs >= it.startAtMs ? order * LONG_AGO + it.startAtMs : -Infinity;
      const key = JSON.stringify([id, it.paragraph]);
      const known = shows.get(key);
      if (!known || (began !== -Infinity && began >= known.began)) shows.set(key, { id, state, began });
    }
  }
  for (const { id, state } of shows.values()) byEl.get(id)!.push(state);
  return new Map([...byEl].map(([id, states]) => [id, composeAnimStates(states)]));
}

export function sampleStep(step: Step, elapsedMs: number, slide: Size): Map<string, AnimState> {
  return sampleSteps([{ step, elapsedMs }], slide);
}

/**
 * Compose the full-timeline AnimState for every element at a given moment.
 *
 * - Steps before `currentIndex` are sampled at their END (phase = after), or at
 *   the time `ages` gives for one that is still going on.
 * - Step `currentIndex` (if 0 <= currentIndex < steps.length) is sampled at
 *   `elapsedInCurrentMs` — the live animating step.
 * - Steps after `currentIndex` are sampled at BEFORE (elapsedMs = -1,
 *   progress = 0, phase = before) so entrance elements remain hidden.
 *
 * `currentIndex = -1` means nothing has been played yet — every step is
 * treated as "future" (before/hidden).
 */
export function timelineSteps(
  steps: readonly Step[],
  currentIndex: number,
  elapsedInCurrentMs: number,
  ages?: ReadonlyMap<number, number>,
): SampledStep[] {
  return steps.map((step, i) => {
    if (i > currentIndex) return { step, elapsedMs: -1 };
    if (i === currentIndex) return { step, elapsedMs: elapsedInCurrentMs, order: i };
    return {
      step,
      elapsedMs: ages?.get(i) ?? stepDurationMs(step),
      sinceNextMs: i === currentIndex - 1 ? elapsedInCurrentMs : LONG_AGO,
      order: i,
    };
  });
}

export function sampleTimeline(
  steps: Step[],
  currentIndex: number,
  elapsedInCurrentMs: number,
  slide: Size,
): Map<string, AnimState> {
  return sampleSteps(timelineSteps(steps, currentIndex, elapsedInCurrentMs), slide);
}
