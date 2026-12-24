import type { Element, Frame, ShapeKind } from '../../../model/element';
import type { ConnectionSite } from '../../../model/connection-site';
import { DIR_E, DIR_N, DIR_NE, DIR_NW, DIR_S, DIR_SE, DIR_SW, DIR_W } from '../../../model/connection-site';
import type { FrameSize } from '../shapes/builder';
import { presetDefinition, presetSites } from '../shapes/preset';
import { fourCardinal } from './defaults';

/** Connection sites for an element, at its size and adjustments. */
export function getConnectionSites(el: Element): readonly ConnectionSite[] {
  return el.type === 'shape'
    ? connectionSitesForKind(el.data.kind, el.frame, el.data.adjustments)
    : fourCardinal();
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
 * at that very point, else one of those {@link connectionSitesForKind} appends.
 * Whatever is not a preset is a rectangle.
 */
export function presetSiteIndex(idx: number, kind?: ShapeKind): number {
  if (kind === 'ellipse') return idx;
  const sites = presetDefinition(kind ?? 'rect')?.sites ?? presetDefinition('rect')!.sites;
  const site = sites[idx];
  if (!site) return idx;
  return CARDINAL_BY_POINT.get(`${site[1]},${site[2]}`) ?? 4 + idx;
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
  const def = kind && presetDefinition(kind);
  if (!def || def.sites.every((_, i) => presetSiteIndex(i, kind) < 4)) return fourCardinal();
  const own = presetSites(kind, size, adjustments).map(({ x, y, angle }) => ({
    x: size.w > 0 ? x / size.w : 0,
    y: size.h > 0 ? y / size.h : 0,
    angle,
  }));
  const [n, e, s, w] = fourCardinal();
  // The middles of its slanted sides' edges, which it has had from the start.
  if (kind === 'parallelogram') return [{ ...n, x: own[1].x }, e, { ...s, x: own[3].x }, w, ...own];
  return [n, e, s, w, ...own];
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
