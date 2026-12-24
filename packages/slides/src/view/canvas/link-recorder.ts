import type { DocumentLayout } from '@wafflebase/docs';
import type { Element } from '../../model/element';
import { readLink, type SlideLinkTarget } from '../../model/links';

export type Point = { x: number; y: number };

/** Where on a slide a click follows a link, in slide coordinates. */
export interface LinkArea {
  target: SlideLinkTarget;
  /** Corners in order; turned with the element. */
  quad: [Point, Point, Point, Point];
}

/**
 * Contexts whose painting reports the links it passes, so that an area is
 * where the glyphs and frames really went: through groups, turned text,
 * tables and live fields alike.
 */
const recorders = new WeakMap<object, { areas: LinkArea[]; group?: SlideLinkTarget }>();

function record(
  ctx: CanvasRenderingContext2D,
  target: SlideLinkTarget,
  x: number, y: number, w: number, h: number,
): void {
  const m = ctx.getTransform();
  const at = (px: number, py: number): Point => ({
    x: m.a * px + m.c * py + m.e,
    y: m.b * px + m.d * py + m.f,
  });
  recorders.get(ctx)!.areas.push({
    target,
    quad: [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)],
  });
}

/**
 * Report the element about to be painted into the box `size`. A group's link
 * belongs to each child without one, not to the gaps between them; its
 * children are painted by `paintChildren`.
 */
export function noteElementLink(
  ctx: CanvasRenderingContext2D,
  element: Exclude<Element, { type: 'connector' }>,
  size: { w: number; h: number },
  paintChildren: () => void = () => undefined,
): void {
  const recorder = recorders.get(ctx);
  if (!recorder) return paintChildren();
  const outer = recorder.group;
  const target = readLink((element.data as { link?: unknown }).link) ?? outer;
  if (element.type !== 'group') {
    if (target) record(ctx, target, 0, 0, size.w, size.h);
    return;
  }
  recorder.group = target;
  paintChildren();
  recorder.group = outer;
}

/** Report the links of a text body painted at (`x`, `y`). */
export function noteTextLinks(
  ctx: CanvasRenderingContext2D,
  layout: DocumentLayout,
  x: number,
  y: number,
  /** Report only the blocks this accepts, as `PaintLayoutOpts.paintsBlock`. */
  notesBlock: (index: number) => boolean = () => true,
): void {
  if (!recorders.has(ctx)) return;
  for (const [index, lb] of layout.blocks.entries()) {
    if (!notesBlock(index)) continue;
    for (const line of lb.lines) {
      for (const run of line.runs) {
        const target = readLink(run.inline.style.href);
        if (target) record(ctx, target, x + lb.x + (line.x ?? 0) + run.x, y + lb.y + line.y, run.width, line.height);
      }
    }
  }
}

/**
 * Whether `ctx` is only painted on for the links. Effects are left out then:
 * they paint into layers, which report nothing.
 */
export function recordsLinks(ctx: CanvasRenderingContext2D): boolean {
  return recorders.has(ctx);
}

/** Have `ctx` report the links of whatever is painted on it into the result. */
export function recordLinks(ctx: CanvasRenderingContext2D): LinkArea[] {
  const areas: LinkArea[] = [];
  recorders.set(ctx, { areas });
  return areas;
}
