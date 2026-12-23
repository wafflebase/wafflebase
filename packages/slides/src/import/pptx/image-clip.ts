import type { FreeformPath, ImageClip } from '../../model/element';
import { parseCustGeomPath } from './freeform';
import { prstAliasAdjustments, prstToShapeKind } from './geometry';
import { attr, child, children } from './xml';

export function parseAdjustments(prstGeom: Element): number[] | undefined {
  const avLst = child(prstGeom, 'avLst');
  if (!avLst) return undefined;
  const gds = children(avLst, 'gd');
  if (gds.length === 0) return undefined;
  const out: number[] = [];
  for (const gd of gds) {
    const fmla = attr(gd, 'fmla') ?? '';
    // PPTX adjustment formulas are `val NNN` for direct values; we
    // surface NNN and let the path builder interpret it.
    const m = /^val\s+(-?\d+(?:\.\d+)?)/.exec(fmla);
    if (m) out.push(Number(m[1]));
  }
  return out.length ? out : undefined;
}

/**
 * The outline a picture's `<p:spPr>` cuts it to, or `undefined` when that is
 * just its frame. Exporters write a plain rectangular picture either as
 * `prst="rect"` or as a four-corner `<a:custGeom>`; both stay clip-free.
 */
export function parseImageClip(spPr: Element | undefined): ImageClip | undefined {
  if (!spPr) return undefined;
  const custGeom = child(spPr, 'custGeom');
  if (custGeom) {
    const path = parseCustGeomPath(custGeom);
    return path && !isFrameRect(path) ? { kind: 'freeform', path } : undefined;
  }
  const prstGeom = child(spPr, 'prstGeom');
  const kind = prstGeom ? prstToShapeKind(attr(prstGeom, 'prst') ?? '') : undefined;
  if (!prstGeom || !kind || kind === 'rect') return undefined;
  const adjustments =
    parseAdjustments(prstGeom) ?? prstAliasAdjustments(attr(prstGeom, 'prst') ?? '');
  return { kind, ...(adjustments ? { adjustments } : {}) };
}

/** True when the path is one straight-edged loop through the frame corners. */
function isFrameRect(path: FreeformPath): boolean {
  const EPS = 1e-3;
  const corners: string[] = [];
  for (const [i, c] of path.commands.entries()) {
    if (c.c === 'Z') continue;
    if (c.c !== 'L' && !(c.c === 'M' && i === 0)) return false;
    const x = Math.round(c.x);
    const y = Math.round(c.y);
    if (Math.abs(c.x - x) > EPS || Math.abs(c.y - y) > EPS) return false;
    const key = `${x},${y}`;
    if (key !== corners[corners.length - 1]) corners.push(key);
  }
  if (corners[0] === corners[corners.length - 1]) corners.pop();
  if (corners.length !== 4 || new Set(corners).size !== 4) return false;
  // Neighbours share an axis; a bow-tie through the same corners does not.
  return corners.every((c, i) => {
    const [ax, ay] = c.split(',');
    const [bx, by] = corners[(i + 1) % 4].split(',');
    return (ax === bx) !== (ay === by);
  });
}
