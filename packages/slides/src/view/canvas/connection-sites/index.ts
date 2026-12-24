import type { Element, FreeformPath, Frame, ShapeKind } from '../../../model/element';
import type { ConnectionSite } from '../../../model/connection-site';
import { freeformSites } from '../../../model/freeform-parts';
import { DIR_E, DIR_N, DIR_NE, DIR_NW, DIR_S, DIR_SE, DIR_SW, DIR_W } from '../../../model/connection-site';
import type { FrameSize } from '../shapes/builder';
import { presetDefinition, presetSites } from '../shapes/preset';
import { fourCardinal } from './defaults';

/** Connection sites for an element, at its size and adjustments. */
export function getConnectionSites(el: Element): readonly ConnectionSite[] {
  const outline = outlineOf(el);
  if (outline?.kind === 'freeform') return [...fourCardinal(), ...freeformSites(outline.path)];
  return el.type === 'shape'
    ? connectionSitesForKind(el.data.kind, el.frame, el.data.adjustments)
    : appendedSites(outline?.kind, el.frame, outline?.adjustments);
}

/** What `el` is drawn as, when that is not a rectangle. */
function outlineOf(el: Element) {
  return el.type === 'shape' ? el.data : el.type === 'image' ? el.data.clip : undefined;
}

const DIAG_LO = 0.5 - Math.SQRT1_2 / 2;
const DIAG_HI = 0.5 + Math.SQRT1_2 / 2;
/**
 * The ellipse's sites, stored since before the others: its definition's order
 * (counterclockwise from the top) and points, with true diagonal normals.
 */
const ELLIPSE_SITES: readonly ConnectionSite[] = Object.freeze([
  { x: 0.5,     y: 0,       angle: DIR_N  }, // 0: N
  { x: DIAG_LO, y: DIAG_LO, angle: DIR_NW }, // 1: NW
  { x: 0,       y: 0.5,     angle: DIR_W  }, // 2: W
  { x: DIAG_LO, y: DIAG_HI, angle: DIR_SW }, // 3: SW
  { x: 0.5,     y: 1,       angle: DIR_S  }, // 4: S
  { x: DIAG_HI, y: DIAG_HI, angle: DIR_SE }, // 5: SE
  { x: 1,       y: 0.5,     angle: DIR_E  }, // 6: E
  { x: DIAG_HI, y: DIAG_LO, angle: DIR_NE }, // 7: NE
]);

/** The definitions' names for the points of `FOUR_CARDINAL`. */
const CARDINAL_BY_POINT = new Map([['hc,t', 0], ['r,vc', 1], ['hc,b', 2], ['l,vc', 3]]);

/**
 * The stored `siteIndex` of site `idx` of a preset's `<a:cxnLst>`: the cardinal
 * at that very point, else one of those {@link connectionSitesForKind} appends;
 * -1 when it has no such site. Whatever is not a preset is a rectangle.
 */
export function presetSiteIndex(idx: number, kind?: ShapeKind): number {
  return kind === 'ellipse' && ELLIPSE_SITES[idx] ? idx : appendedSiteIndex(idx, kind);
}

function appendedSiteIndex(idx: number, kind?: ShapeKind): number {
  const site = (presetDefinition(kind ?? 'rect') ?? presetDefinition('rect')!).sites[idx];
  return site ? (CARDINAL_BY_POINT.get(`${site[1]},${site[2]}`) ?? 4 + idx) : -1;
}

/** {@link presetSiteIndex} for an element that is there: a picture has the sites of its outline. */
export function elementSiteIndex(el: Element, idx: number): number {
  return el.type === 'shape' ? presetSiteIndex(idx, el.data.kind) : appendedSiteIndex(idx, outlineOf(el)?.kind);
}

/** Within a thousandth of the frame; a site in a file is rounded to less. */
const samePoint = (a: ConnectionSite, b: ConnectionSite) => Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.y - b.y) < 1e-3;

/** The index in `sites` of the one at the point of `site`; -1 without. */
export function siteIndexAt(sites: readonly ConnectionSite[], site: ConnectionSite): number {
  return sites.findIndex((s) => samePoint(s, site));
}

/** The frame's four in the order of `rect`: top, left, bottom, right. */
const RECT_SITES = [0, 3, 2, 1].map((i) => fourCardinal()[i]);

/** The `<a:cxnLst>` a freeform is exported with: any of its sites may be in use. */
export function exportedFreeformSites(path: FreeformPath): readonly ConnectionSite[] {
  return [...RECT_SITES, ...freeformSites(path)];
}

/**
 * The place of the stored `siteIndex` in the `<a:cxnLst>` that `el` has in a
 * file; `undefined` for a side of the frame where its preset has no site.
 */
export function exportedSiteIndex(el: Element, siteIndex: number): number | undefined {
  const sites = getConnectionSites(el);
  const site = sites[siteIndex] ?? sites[0];
  const outline = outlineOf(el);
  const own =
    outline?.kind === 'freeform'
      ? outline.path && exportedFreeformSites(outline.path)
      : outline && ownSites(outline.kind, el.frame, outline.adjustments);
  const listed = own ?? RECT_SITES;
  // Its own number first: two sites of a preset may meet in one point.
  return [siteIndex - 4, siteIndex, ...listed.keys()].find((i) => listed[i] && samePoint(listed[i], site));
}

/** The sites of a preset in `<a:cxnLst>` order. */
function ownSites(kind: ShapeKind, size: FrameSize, adjustments?: number[]): ConnectionSite[] | undefined {
  if (!presetDefinition(kind)) return undefined;
  return presetSites(kind, size, adjustments).map(({ x, y, angle }) => ({
    x: size.w > 0 ? x / size.w : 0,
    y: size.h > 0 ? y / size.h : 0,
    angle,
  }));
}

/** The frame's four and, if the preset has others, all of its own. */
function appendedSites(kind: ShapeKind | undefined, size: FrameSize, adjustments?: number[]): readonly ConnectionSite[] {
  const def = kind && presetDefinition(kind);
  if (!def || def.sites.every((_, i) => appendedSiteIndex(i, kind) < 4)) return fourCardinal();
  return [...fourCardinal(), ...ownSites(kind, size, adjustments)!];
}

/**
 * The same list by kind, for importers and authors that choose a `siteIndex`
 * before there is an `Element`; without a `size`, that of a unit square.
 * `undefined` is an element that is no shape.
 *
 * Indices are stored, so their meaning is fixed: 0-3 are the frame's N, E, S
 * and W, as every kind had them first, and the preset's own sites follow from
 * 4 on where it has others. An older client takes those for N.
 */
export function connectionSitesForKind(
  kind: ShapeKind | undefined,
  size: FrameSize = { w: 1, h: 1 },
  adjustments?: number[],
): readonly ConnectionSite[] {
  if (kind === 'ellipse') return ELLIPSE_SITES;
  const sites = appendedSites(kind, size, adjustments);
  if (kind !== 'parallelogram') return sites;
  // The middles of its slanted sides' edges, which it has had from the start.
  const [n, e, s, w, ...own] = sites;
  return [{ ...n, x: own[1].x }, e, { ...s, x: own[3].x }, w, ...own];
}

/**
 * World-space position and outward-normal angle of a connection site
 * on `el`. `el.frame` is in slide-logical coordinates.
 *
 * Mirrors the paint-time transform order in `element-renderer.ts`:
 * `translate(centre) → rotate → scale(flip) → translate(-w/2,-h/2)`.
 * Applied to a local point that means flip first (centre-relative),
 * then rotate, then place in world coords. OOXML `cxnLst` entries
 * (and therefore stored `ConnectionSite`s) are in pre-flip local
 * coords, so attached connectors land on the visually-correct edge
 * even when the target has `flipH`/`flipV` set.
 */
export function siteWorldPos(
  el: { frame: Frame },
  site: ConnectionSite,
): { x: number; y: number; angle: number } {
  let lx = site.x * el.frame.w;
  let ly = site.y * el.frame.h;
  if (el.frame.flipH) lx = el.frame.w - lx;
  if (el.frame.flipV) ly = el.frame.h - ly;
  const cx = el.frame.w / 2;
  const cy = el.frame.h / 2;
  const r = el.frame.rotation;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const rx = cos * (lx - cx) - sin * (ly - cy) + cx;
  const ry = sin * (lx - cx) + cos * (ly - cy) + cy;
  let a = site.angle;
  if (el.frame.flipH) a = Math.PI - a;
  if (el.frame.flipV) a = -a;
  return {
    x: el.frame.x + rx,
    y: el.frame.y + ry,
    angle: a + r,
  };
}
