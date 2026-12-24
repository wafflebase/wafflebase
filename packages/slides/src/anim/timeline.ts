import { slideTriggers, type Slide, type SlideAnimation } from '../model/presentation';
import { animationTiming, timingMs } from './behaviors';
import type { UnitCounter } from './paragraph-counts';

export type ScheduledAnim = {
  anim: SlideAnimation;
  /** The paragraph of the element's text this plays on. Absent ⇒ the element. */
  paragraph?: number;
  startAtMs: number;
  /** An endless one ends after its first run, as far as the others are concerned. */
  endAtMs: number;
  /** The words or letters of each paragraph, of an effect that goes through them. */
  units?: readonly number[];
};
export type Step = { items: ScheduledAnim[] };

const STARTS: ReadonlySet<unknown> = new Set(['onClick', 'withPrev', 'afterPrev']);

/**
 * `anims` with each by-paragraph one written out, one entry per paragraph: the
 * ones it lists, or all of them one after the other. `counts` holds the
 * paragraphs of each element with text; another has none to go through.
 */
export function expandParagraphs(
  anims: readonly SlideAnimation[],
  counts: ReadonlyMap<string, number> | undefined,
): Array<{ anim: SlideAnimation; paragraph?: number }> {
  return anims.flatMap((anim) => {
    const count = anim.byParagraph ? counts?.get(anim.elementId) : undefined;
    if (count === undefined) return [{ anim }];
    const seen = new Set<number>();
    const listed = (Array.isArray(anim.paragraphs) ? anim.paragraphs : []).filter((p) => {
      const ok = Number.isInteger(p?.index) && p.index >= 0 && p.index < count && !seen.has(p.index);
      if (ok) seen.add(p.index);
      return ok && STARTS.has(p.start);
    });
    const entries = listed.length
      ? listed
      : Array.from({ length: count }, (_, index) => ({ index, start: 'afterPrev' as const }));
    return entries.map(({ index, start }, i) => ({
      anim: i === 0 ? anim : { ...anim, id: `${anim.id}#${i}`, start },
      paragraph: index,
    }));
  });
}

/** How much faster or slower than written `anim` plays since its duration was edited. */
export function timingRate(anim: SlideAnimation, writtenMs: number): number {
  return writtenMs > 0 && anim.durationMs >= 0 ? anim.durationMs / writtenMs : 1;
}

/** How long one effect takes, and what it goes through. */
export function scheduled(
  { anim, paragraph }: { anim: SlideAnimation; paragraph?: number },
  counter: UnitCounter | undefined,
): { dur: number; units?: readonly number[] } {
  const timing = animationTiming(anim);
  if (!timing) return { dur: anim.durationMs };
  const units = timing.iterate && counter?.(anim.elementId, timing.iterate.by);
  const count = paragraph === undefined ? units?.reduce((a, b) => a + b, 0) : units?.[paragraph];
  return {
    dur: timingMs(timing, count ?? 1) * timingRate(anim, timing.of.durationMs),
    ...(units && { units }),
  };
}

export interface CompileOptions {
  existingElementIds?: Set<string>;
  paragraphCounts?: Map<string, number>;
  unitCounter?: UnitCounter;
}

export function compileTimeline(slide: Pick<Slide, 'animations'>, opts?: CompileOptions): Step[] {
  // A peer writes these: a list may be none, or have holes.
  const raw = (Array.isArray(slide.animations) ? slide.animations : []).filter(
    (a) => !!a && (!opts?.existingElementIds || opts.existingElementIds.has(a.elementId)),
  );
  const seq = expandParagraphs(raw, opts?.paragraphCounts);

  const steps: Step[] = [];
  let cur: ScheduledAnim[] | null = null;
  let prev: ScheduledAnim | null = null;

  for (const { anim, paragraph } of seq) {
    const { dur, units } = scheduled({ anim, paragraph }, opts?.unitCounter);
    const target = { anim, ...(paragraph !== undefined && { paragraph }), ...(units && { units }) };
    const delay = anim.delayMs ?? 0;
    let sa: ScheduledAnim;
    if (anim.start === 'onClick' || cur === null) {
      cur = [];
      steps.push({ items: cur });
      const startAtMs: number = delay;
      sa = { ...target, startAtMs, endAtMs: startAtMs + dur };
      cur.push(sa); prev = sa;
    } else if (anim.start === 'withPrev') {
      const startAtMs: number = (prev?.startAtMs ?? 0) + delay;
      sa = { ...target, startAtMs, endAtMs: startAtMs + dur };
      cur.push(sa); prev = sa;
    } else { // afterPrev
      const startAtMs: number = (prev?.endAtMs ?? 0) + delay;
      sa = { ...target, startAtMs, endAtMs: startAtMs + dur };
      cur.push(sa); prev = sa;
    }
  }
  return steps;
}

/** The steps each trigger of `slide` plays, by the element that is clicked. */
export function compileTriggers(slide: Slide, opts?: CompileOptions): Map<string, Step[][]> {
  const out = new Map<string, Step[][]>();
  for (const { elementId, animations } of slideTriggers(slide)) {
    if (opts?.existingElementIds && !opts.existingElementIds.has(elementId)) continue;
    const steps = compileTimeline({ animations }, opts);
    if (steps.length > 0) out.set(elementId, [...(out.get(elementId) ?? []), steps]);
  }
  return out;
}
