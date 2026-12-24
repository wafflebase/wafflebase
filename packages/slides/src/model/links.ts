import { isSafeUrl } from '@wafflebase/core/url';

/** Where a slideshow goes without a slide being named; `viewed` is the slide before this one, `end` leaves. */
export type SlideJump = 'next' | 'previous' | 'first' | 'last' | 'viewed' | 'end';

const JUMPS: ReadonlySet<string> = new Set<SlideJump>(['next', 'previous', 'first', 'last', 'viewed', 'end']);

/** A selection of the deck's slides to show in an order of its own ↔ `<p:custShow>`. */
export type CustomShow = { id: string; name: string; slideIds: string[] };

const MAX_SHOWS = 256;
const MAX_SHOW_SLIDES = 10_000;

/** The readable entries of a stored `meta.customShows`. */
export function normalizeCustomShows(raw: unknown): CustomShow[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_SHOWS).flatMap((entry): CustomShow[] => {
    const { id, name, slideIds } = (entry ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string' || !id || typeof name !== 'string' || !Array.isArray(slideIds)) return [];
    const ids = slideIds.slice(0, MAX_SHOW_SLIDES).filter((s): s is string => typeof s === 'string');
    return [{ id, name, slideIds: ids }];
  });
}

/**
 * Where a link leads. A run (`InlineStyle.href`) and an element (`data.link`)
 * store it as one string: a URL, `#slide=<id>`, `#slide:<jump>`, `#show=<id>` or
 * `#showonce=<id>`, which comes back after the custom show. Clients that do not
 * know one of them refuse it as an unsafe URL, so it does nothing there.
 */
export type SlideLinkTarget =
  | { kind: 'url'; url: string }
  | { kind: 'slide'; slideId: string }
  | { kind: 'jump'; jump: SlideJump }
  | { kind: 'show'; showId: string; returns?: true };

export function slideHref(target: Exclude<SlideLinkTarget, { kind: 'url' }>): string {
  switch (target.kind) {
    case 'slide':
      return `#slide=${encodeURIComponent(target.slideId)}`;
    case 'show':
      return `#show${target.returns ? 'once' : ''}=${encodeURIComponent(target.showId)}`;
    case 'jump':
      return `#slide:${target.jump}`;
  }
}

function decoded(text: string): string | undefined {
  try {
    return decodeURIComponent(text) || undefined;
  } catch {
    return undefined;
  }
}

/** Read a stored link; `undefined` for anything that must not be followed. */
export function readLink(href: unknown): SlideLinkTarget | undefined {
  if (typeof href !== 'string' || href === '') return undefined;
  if (href.startsWith('#slide=')) {
    const slideId = decoded(href.slice('#slide='.length));
    return slideId ? { kind: 'slide', slideId } : undefined;
  }
  const show = /^#show(once)?=(.*)$/s.exec(href);
  if (show) {
    const showId = decoded(show[2]);
    return showId ? { kind: 'show', showId, ...(show[1] && { returns: true as const }) } : undefined;
  }
  if (href.startsWith('#slide:')) {
    const jump = href.slice('#slide:'.length);
    return JUMPS.has(jump) ? { kind: 'jump', jump: jump as SlideJump } : undefined;
  }
  return isSafeUrl(href) ? { kind: 'url', url: href } : undefined;
}

/**
 * Index of the slide a link leads to from the one at `from`, or -1. A jump
 * passes over hidden slides, as the slideshow does; a named slide does not.
 * Custom shows, `viewed` and `end` mean something to a running slideshow only.
 */
export function linkedSlideIndex(
  target: SlideLinkTarget,
  slides: ReadonlyArray<{ id: string; hidden?: true }>,
  from: number,
): number {
  if (target.kind === 'url' || target.kind === 'show') return -1;
  if (target.kind === 'slide') return slides.findIndex((s) => s.id === target.slideId);
  if (target.jump === 'viewed' || target.jump === 'end') return -1;
  const back = target.jump === 'previous' || target.jump === 'last';
  let i = { next: from + 1, previous: from - 1, first: 0, last: slides.length - 1 }[target.jump];
  while (slides[i]?.hidden) i += back ? -1 : 1;
  return slides[i] ? i : -1;
}
