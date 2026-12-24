import type { AnimState } from '../../anim/state';
import type { SlideLinkTarget } from '../../model/links';
import {
  deckSlideHeight,
  slideStaticElements,
  SLIDE_WIDTH,
  type Slide,
  type SlidesDocument,
} from '../../model/presentation';
import { recordLinks, type LinkArea, type Point } from './link-recorder';
import { drawSlide } from './slide-renderer';

/** The links of `slide` as painted; a later one is on top of an earlier. */
export function slideLinkAreas(
  slide: Slide,
  doc: SlidesDocument,
  animStates?: ReadonlyMap<string, AnimState>,
): LinkArea[] {
  if (!hasLink(slide.elements) && !hasLink(slideStaticElements(slide, doc))) return [];
  const canvas = typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(1, 1)
    : document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (!ctx) return [];
  const areas = recordLinks(ctx);
  const host = { hostWidth: SLIDE_WIDTH, hostHeight: deckSlideHeight(doc.meta), dpr: 1 };
  drawSlide(ctx, slide, doc, host, undefined, undefined, animStates);
  return areas;
}

/** What a click at `p` follows. */
export function linkAt(areas: readonly LinkArea[], p: Point): SlideLinkTarget | undefined {
  for (let i = areas.length - 1; i >= 0; i--) {
    if (contains(areas[i].quad, p)) return areas[i].target;
  }
  return undefined;
}

/** Inside a parallelogram when on the same side of all four edges. */
function contains(quad: LinkArea['quad'], p: Point): boolean {
  let side = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross === 0) continue;
    if (side !== 0 && Math.sign(cross) !== side) return false;
    side = Math.sign(cross);
  }
  return side !== 0;
}

/**
 * Whether anything in `node` might be a link: a cheap look before painting a
 * slide only to find out.
 */
function hasLink(node: unknown, depth = 0): boolean {
  if (!node || typeof node !== 'object' || depth > 40) return false;
  if (Array.isArray(node)) return node.some((n) => hasLink(n, depth + 1));
  const o = node as Record<string, unknown>;
  return typeof o.href === 'string' || typeof o.link === 'string'
    || Object.values(o).some((v) => hasLink(v, depth + 1));
}
