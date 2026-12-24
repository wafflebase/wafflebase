import type { FreeformPath, ImageClip, ShapeKind } from '../../model/element';
import { parseCustGeomPath, shapeExtent } from './freeform';
import { presetDefinition } from '../../view/canvas/shapes/preset';
import { prstToShapeKind } from './geometry';
import { attr, child, children } from './xml';

/**
 * The `<a:avLst>` of a preset as our stored array, one entry per adjustment of
 * `kind` in the order its definition lists them. A file may name only some of
 * them; the others get their default. `undefined` when it sets none.
 */
export function parseAdjustments(prstGeom: Element, kind: ShapeKind): number[] | undefined {
  return readAdjustments(prstGeom, presetDefinition(kind)?.adjustments ?? []);
}

/** The values the `<a:avLst>` of `host` gives `slots`; `undefined` when none. */
export function readAdjustments(
  host: Element,
  slots: ReadonlyArray<{ name: string; value: number }>,
): number[] | undefined {
  const avLst = child(host, 'avLst');
  const values = new Map<string | undefined, number>();
  for (const gd of avLst ? children(avLst, 'gd') : []) {
    const m = /^val\s+(-?\d+(?:\.\d+)?)/.exec(attr(gd, 'fmla') ?? '');
    if (m) values.set(attr(gd, 'name'), Number(m[1]));
  }
  if (!slots.some((s) => values.has(s.name))) return undefined;
  return slots.map((s) => values.get(s.name) ?? s.value);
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
    const path = parseCustGeomPath(custGeom, shapeExtent(spPr));
    return path && !isFrameRect(path) ? { kind: 'freeform', path } : undefined;
  }
  const prstGeom = child(spPr, 'prstGeom');
  const kind = prstGeom ? prstToShapeKind(attr(prstGeom, 'prst') ?? '') : undefined;
  // A line has no area to cut to.
  if (!prstGeom || !kind || kind === 'rect' || /^line|Connector\d$/.test(kind)) return undefined;
  const adjustments = parseAdjustments(prstGeom, kind);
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
