import type { Slide, SlideAnimation } from '../model/presentation';

export type ScheduledAnim = {
  anim: SlideAnimation;
  /** The paragraph of the element's text this plays on. Absent ⇒ the element. */
  paragraph?: number;
  startAtMs: number;
  endAtMs: number;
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

export function compileTimeline(
  slide: Slide,
  opts?: { existingElementIds?: Set<string>; paragraphCounts?: Map<string, number> },
): Step[] {
  const raw = (slide.animations ?? []).filter(
    (a) => !opts?.existingElementIds || opts.existingElementIds.has(a.elementId),
  );
  const seq = expandParagraphs(raw, opts?.paragraphCounts);

  const steps: Step[] = [];
  let cur: ScheduledAnim[] | null = null;
  let prev: ScheduledAnim | null = null;

  for (const { anim, paragraph } of seq) {
    const target = paragraph === undefined ? { anim } : { anim, paragraph };
    const dur = anim.durationMs;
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
