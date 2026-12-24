import type { DocumentLayout } from '@wafflebase/docs';
import type { Element } from '../../model/element';
import { boundingBox } from '../../model/frame';
import { readLink, type SlideLinkTarget } from '../../model/links';

export type Point = { x: number; y: number };

/** Corners in order, in slide coordinates; turned with the element. */
export type Quad = [Point, Point, Point, Point];

/** Where on a slide a click follows a link. */
export interface LinkArea {
  target: SlideLinkTarget;
  quad: Quad;
}

/** What a pointer meets on a slide; a later area is on top of an earlier. */
export interface PointerAreas {
  links: LinkArea[];
  /** Links that are followed when the pointer comes over them. */
  hovers: LinkArea[];
  /** The elements that were asked for. */
  elements: Array<{ id: string; quad: Quad }>;
}

type Targets = { click?: SlideLinkTarget; hover?: SlideLinkTarget; id?: string };

/**
 * Contexts whose painting reports the links it passes, so that an area is
 * where the glyphs and frames really went: through groups, turned text,
 * tables and live fields alike.
 */
const recorders = new WeakMap<object, { areas: PointerAreas; wanted: ReadonlySet<string>; group: Targets }>();

/** Leeway around a line, in slide px. */
const LINE_REACH = 8;

function record(
  ctx: CanvasRenderingContext2D,
  { click, hover, id }: Targets,
  x: number, y: number, w: number, h: number,
): void {
  if (!click && !hover && id === undefined) return;
  const m = ctx.getTransform();
  const at = (px: number, py: number): Point => ({
    x: m.a * px + m.c * py + m.e,
    y: m.b * px + m.d * py + m.f,
  });
  const quad: Quad = [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];
  const { areas } = recorders.get(ctx)!;
  if (click) areas.links.push({ target: click, quad });
  if (hover) areas.hovers.push({ target: hover, quad });
  if (id !== undefined) areas.elements.push({ id, quad });
}

/** What the element itself leads to, or else the group it is in. */
function targetsOf(ctx: CanvasRenderingContext2D, element: Element): Targets {
  const { group, wanted } = recorders.get(ctx)!;
  const own = (element.type === 'connector' ? element : element.data) as { link?: unknown; hoverLink?: unknown };
  return {
    click: readLink(own.link) ?? group.click,
    hover: readLink(own.hoverLink) ?? group.hover,
    id: wanted.has(element.id) ? element.id : group.id,
  };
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
  const targets = targetsOf(ctx, element);
  if (element.type !== 'group') return record(ctx, targets, 0, 0, size.w, size.h);
  const outer = recorder.group;
  recorder.group = targets;
  paintChildren();
  recorder.group = outer;
}

/** Report a connector, painted in the coordinates its frame is in. */
export function noteConnectorLink(
  ctx: CanvasRenderingContext2D,
  element: Extract<Element, { type: 'connector' }>,
): void {
  if (!recorders.has(ctx) || !element.frame) return;
  const { x, y, w, h } = boundingBox(element.frame);
  record(ctx, targetsOf(ctx, element), x - LINE_REACH, y - LINE_REACH, w + 2 * LINE_REACH, h + 2 * LINE_REACH);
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
        const { href, hoverHref } = run.inline.style;
        if (!href && !hoverHref) continue;
        const targets = { click: readLink(href), hover: readLink(hoverHref) };
        record(ctx, targets, x + lb.x + (line.x ?? 0) + run.x, y + lb.y + line.y, run.width, line.height);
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

/** Have `ctx` report what is painted on it into the result, `wanted` elements included. */
export function recordLinks(ctx: CanvasRenderingContext2D, wanted: ReadonlySet<string> = new Set()): PointerAreas {
  const areas: PointerAreas = { links: [], hovers: [], elements: [] };
  recorders.set(ctx, { areas, wanted, group: {} });
  return areas;
}
