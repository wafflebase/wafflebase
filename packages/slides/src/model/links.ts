import { isSafeUrl } from '@wafflebase/core/url';

/** Where a slideshow goes without a slide being named. */
export type SlideJump = 'next' | 'previous' | 'first' | 'last';

const JUMPS: ReadonlySet<string> = new Set<SlideJump>(['next', 'previous', 'first', 'last']);

/**
 * Where a link leads. A run (`InlineStyle.href`) and an element (`data.link`)
 * store it as one string: a URL, `#slide=<id>` or `#slide:<jump>`. Clients that
 * do not know the last two refuse them as unsafe URLs, so they do nothing there.
 */
export type SlideLinkTarget =
  | { kind: 'url'; url: string }
  | { kind: 'slide'; slideId: string }
  | { kind: 'jump'; jump: SlideJump };

export function slideHref(target: Exclude<SlideLinkTarget, { kind: 'url' }>): string {
  return target.kind === 'slide' ? `#slide=${encodeURIComponent(target.slideId)}` : `#slide:${target.jump}`;
}

/** Read a stored link; `undefined` for anything that must not be followed. */
export function readLink(href: unknown): SlideLinkTarget | undefined {
  if (typeof href !== 'string' || href === '') return undefined;
  if (href.startsWith('#slide=')) {
    try {
      const slideId = decodeURIComponent(href.slice('#slide='.length));
      return slideId ? { kind: 'slide', slideId } : undefined;
    } catch {
      return undefined;
    }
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
 */
export function linkedSlideIndex(
  target: SlideLinkTarget,
  slides: ReadonlyArray<{ id: string; hidden?: true }>,
  from: number,
): number {
  if (target.kind === 'url') return -1;
  if (target.kind === 'slide') return slides.findIndex((s) => s.id === target.slideId);
  const back = target.jump === 'previous' || target.jump === 'last';
  let i = { next: from + 1, previous: from - 1, first: 0, last: slides.length - 1 }[target.jump];
  while (slides[i]?.hidden) i += back ? -1 : 1;
  return slides[i] ? i : -1;
}
