import type { Slide, SlidesDocument } from './presentation';

/** A named group of consecutive slides in the slide list ↔ `<p14:section>`. */
export type Section = { id: string; name: string };

/** Where a section lies in the slide list: `count` slides from index `start`. */
export type SectionSpan = Section & { start: number; count: number };

type SectionedDeck = {
  slides: ReadonlyArray<Pick<Slide, 'id' | 'sectionId'>>;
  sections?: SlidesDocument['sections'];
};

/** The usable entries of a stored section list: with an id, and the first of each. */
export function migrateSections(raw: unknown): Section[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, Section>();
  for (const s of raw as Array<Partial<Section> | null | undefined>) {
    if (typeof s?.id !== 'string' || !s.id || byId.has(s.id)) continue;
    byId.set(s.id, { id: s.id, name: typeof s.name === 'string' ? s.name : '' });
  }
  return [...byId.values()];
}

/**
 * The deck's sections with the slides each one holds. Empty for a deck without
 * sections; otherwise every slide is in exactly one and each is contiguous,
 * whatever is stored.
 *
 * The slide order and the tags (`Slide.sectionId`) are separate CRDT values, so
 * two concurrent moves, or a client that knows no sections, can leave a slide
 * among those of another section. The slide order wins: the tags kept are the
 * longest run that follows the order of the section list, and every other slide
 * joins the slide before it.
 */
export function sectionSpans(deck: SectionedDeck): SectionSpan[] {
  const sections = deck.sections ?? [];
  if (sections.length === 0) return [];
  const indexOf = new Map(sections.map((s, i) => [s.id, i]));
  const tags = deck.slides.map((s) => (s.sectionId === undefined ? undefined : indexOf.get(s.sectionId)));

  // Longest non-decreasing subsequence. `tails[n]` is the slide that ends the
  // best run of n + 1, `prev` the slide before each one in its run.
  const tails: number[] = [];
  const prev: number[] = [];
  tags.forEach((tag, i) => {
    if (tag === undefined) return;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tags[tails[mid]]! <= tag) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  });
  const kept = new Set<number>();
  for (let i = tails[tails.length - 1] ?? -1; i >= 0; i = prev[i]) kept.add(i);

  const first = tags.find((_, i) => kept.has(i)) ?? 0;
  const counts = sections.map(() => 0);
  let current = first;
  tags.forEach((tag, i) => {
    if (kept.has(i)) current = tag!;
    counts[current] += 1;
  });
  let start = 0;
  return sections.map((s, i) => {
    const span = { ...s, start, count: counts[i] };
    start += counts[i];
    return span;
  });
}

/** The section of the slide at `index`, or `undefined` in a deck without any. */
export function sectionAt(spans: readonly SectionSpan[], index: number): SectionSpan | undefined {
  return spans.find((s) => index >= s.start && index < s.start + s.count);
}

/**
 * The tags to write so that each slide stores the section it resolves to. Run
 * before an edit of the sections, so that the edit does not change what an
 * untagged or stray slide elsewhere resolves to.
 */
export function sectionTagFixes(deck: SectionedDeck): Map<string, string> {
  const fixes = new Map<string, string>();
  for (const span of sectionSpans(deck)) {
    for (const slide of deck.slides.slice(span.start, span.start + span.count)) {
      if (slide.sectionId !== span.id) fixes.set(slide.id, span.id);
    }
  }
  return fixes;
}

/**
 * The section for slides `moving` (or a new one, with none moving) that land at
 * `toIndex` among the rest: `wanted` when the deck has it, else that of the
 * slide they follow, else that of the slide they come before.
 */
export function sectionIdForMove(
  deck: SectionedDeck,
  moving: ReadonlySet<string>,
  toIndex: number,
  wanted?: string,
): string | undefined {
  const spans = sectionSpans(deck);
  if (spans.length === 0) return undefined;
  if (wanted !== undefined && spans.some((s) => s.id === wanted)) return wanted;
  const rest = deck.slides.flatMap((s, i) => (moving.has(s.id) ? [] : [i]));
  const neighbour = rest[Math.min(Math.max(0, toIndex - 1), rest.length - 1)] ?? 0;
  return (sectionAt(spans, neighbour) ?? spans[0]).id;
}

/** An edit of the sections, worked out once for both stores. */
export interface SectionEdit {
  /** Sections to insert, in order, after the one named (`null`: at the front). */
  insert?: { sections: Section[]; after: string | null };
  /** The section to take out of the list. */
  remove?: string;
  /** Tags to write; `undefined` clears one. */
  tags: Map<string, string | undefined>;
}

/**
 * Start `section` at `slideId`: it takes that slide and the rest of the section
 * it is in. In a deck without sections, `leading` takes the slides before it, as
 * in PowerPoint. `undefined` when the deck lacks the slide.
 */
export function planAddSection(
  deck: SectionedDeck,
  slideId: string,
  section: Section,
  leading: Section,
): SectionEdit | undefined {
  const at = deck.slides.findIndex((s) => s.id === slideId);
  if (at < 0) return undefined;
  const tags = new Map<string, string | undefined>(sectionTagFixes(deck));
  const old = sectionAt(sectionSpans(deck), at);
  const end = old ? old.start + old.count : deck.slides.length;
  for (const s of deck.slides.slice(at, end)) tags.set(s.id, section.id);
  if (old) return { insert: { sections: [section], after: old.id }, tags };
  for (const s of deck.slides.slice(0, at)) tags.set(s.id, leading.id);
  return { insert: { sections: at > 0 ? [leading, section] : [section], after: null }, tags };
}

/**
 * Remove a section and keep its slides, which join the one before it, or the
 * one after it when it is the first. `undefined` when the deck lacks it.
 */
export function planRemoveSection(deck: SectionedDeck, sectionId: string): SectionEdit | undefined {
  const spans = sectionSpans(deck);
  const i = spans.findIndex((s) => s.id === sectionId);
  if (i < 0) return undefined;
  const heir = (spans[i - 1] ?? spans[i + 1])?.id;
  const tags = new Map<string, string | undefined>(sectionTagFixes(deck));
  for (const s of deck.slides.slice(spans[i].start, spans[i].start + spans[i].count)) tags.set(s.id, heir);
  return { remove: sectionId, tags };
}

/**
 * Where a section and its slides go when it moves to `toIndex` of the section
 * list: after section `after` (`null`: to the front), the slides to `slideIndex`
 * among the rest. `undefined` when nothing moves.
 */
export function planMoveSection(
  deck: SectionedDeck,
  sectionId: string,
  toIndex: number,
): { after: string | null; slideIds: string[]; slideIndex: number } | undefined {
  const spans = sectionSpans(deck);
  const from = spans.findIndex((s) => s.id === sectionId);
  const to = Math.max(0, Math.min(toIndex, spans.length - 1));
  if (from < 0 || from === to) return undefined;
  const { start, count } = spans[from];
  const before = spans.filter((s) => s.id !== sectionId).slice(0, to);
  return {
    after: before[before.length - 1]?.id ?? null,
    slideIds: deck.slides.slice(start, start + count).map((s) => s.id),
    slideIndex: before.reduce((n, s) => n + s.count, 0),
  };
}

/** What one step (or a jump `toEnd`) up or down the slide list does to slides. */
export interface SlideStep {
  /** The slides, in deck order. */
  slideIds: string[];
  /** Their new first index among the rest, for `store.moveSlides`. */
  toIndex: number;
  sectionId?: string;
}

/**
 * A step crosses the edge of a section on its own: from the first slot of one,
 * "up" puts the slides last in the section before, at the same index.
 * `undefined` when the slides are already as far as they go.
 */
export function planSlideStep(
  deck: SectionedDeck,
  slideIds: readonly string[],
  direction: 'up' | 'down',
  toEnd = false,
): SlideStep | undefined {
  const ids = new Set(slideIds);
  const indices = deck.slides.flatMap((s, i) => (ids.has(s.id) ? [i] : []));
  if (indices.length === 0) return undefined;
  const first = indices[0];
  const last = indices[indices.length - 1];
  const adjacent = last - first === indices.length - 1;
  const spans = sectionSpans(deck);
  const own = sectionAt(spans, direction === 'up' ? first : last);
  const at = own ? spans.indexOf(own) : -1;
  const end = deck.slides.length - indices.length;
  const step = (toIndex: number, section?: SectionSpan): SlideStep => ({
    slideIds: indices.map((i) => deck.slides[i].id),
    toIndex,
    ...(section && { sectionId: section.id }),
  });

  if (toEnd) {
    const toIndex = direction === 'up' ? 0 : end;
    const section = direction === 'up' ? spans[0] : spans[spans.length - 1];
    return adjacent && first === toIndex && own === section ? undefined : step(toIndex, section);
  }
  if (direction === 'up') {
    if (own && first === own.start) return at > 0 ? step(first, spans[at - 1]) : undefined;
    return first > 0 ? step(first - 1, own) : undefined;
  }
  if (own && last === own.start + own.count - 1) {
    return at < spans.length - 1 ? step(last - indices.length + 1, spans[at + 1]) : undefined;
  }
  if (last === deck.slides.length - 1) return undefined;
  return step(Math.min(end, first + 1), adjacent ? own : undefined);
}
