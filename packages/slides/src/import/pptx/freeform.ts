import type { ConnectionSite } from '../../model/connection-site';
import type { FreeformCommand, FreeformPart, FreeformPath } from '../../model/element';
import { builtinGuides, evaluateFormula } from '../../view/canvas/shapes/preset';
import { elementChildren } from './style-matrix';
import { attr, attrBool, attrInt, child, children } from './xml';

/** OOXML angles are in 60000ths of a degree. */
function angToRad(v: number): number {
  return (v / 60_000) * (Math.PI / 180);
}

/** Size of a shape in EMU: what `w`, `h` and the other guides are measured in. */
export type Extent = { w: number; h: number };

/** The extent an `<a:xfrm>` gives; nothing for a shape that inherits its frame. */
export function shapeExtent(spPr: Element | undefined): Extent {
  const xfrm = spPr && child(spPr, 'xfrm');
  const ext = xfrm && child(xfrm, 'ext');
  return { w: (ext && attrInt(ext, 'cx')) ?? 0, h: (ext && attrInt(ext, 'cy')) ?? 0 };
}

/** A number for the value of an attribute, a literal or the name of a guide. */
type Guides = (value: string | undefined) => number | undefined;

const NUMBER = /^[+-]?\d+(\.\d+)?$/;

/** More guides than any real shape has. Each is evaluated once, in order. */
const MAX_GUIDES = 20_000;

/**
 * The `<a:avLst>` and `<a:gdLst>` of a custom geometry, with the evaluator of
 * the presets. A guide can only use those before it, so this is one pass; one
 * that cannot be evaluated is left out, and so is what depends on it.
 */
function parseGuides(custGeom: Element, size: Extent): Guides {
  const values = builtinGuides(size);
  const guides: Guides = (value) => {
    const token = value?.trim() ?? '';
    return values.get(token) ?? (NUMBER.test(token) ? Number(token) : undefined);
  };
  const list = ['avLst', 'gdLst'].flatMap((name) => {
    const lst = child(custGeom, name);
    return lst ? children(lst, 'gd') : [];
  });
  for (const gd of list.slice(0, MAX_GUIDES)) {
    const name = attr(gd, 'name');
    const v = evaluateFormula(attr(gd, 'fmla') ?? '', guides);
    if (name && v !== undefined && Number.isFinite(v)) values.set(name, v);
  }
  return guides;
}

type Pt = { x: number; y: number };

/**
 * The parameter of an ellipse at the angle OOXML gives, which is that of the
 * ray from the center. They differ between the axes unless it is a circle.
 */
function ellipseParameter(angle: number, wR: number, hR: number): number {
  const t = Math.atan2(wR * Math.sin(angle), hR * Math.cos(angle));
  // The one in the same turn, so that a sweep keeps its length.
  return t + 2 * Math.PI * Math.round((angle - t) / (2 * Math.PI));
}

/**
 * Parse an OOXML `<a:custGeom>` into a normalized {@link FreeformPath}.
 *
 * Each `<a:path w h>` declares its own coordinate space, or draws in the
 * shape's when it leaves them out; we normalize
 * every point to `[0, 1]` of that space so the renderer can scale
 * the stored geometry to any frame. Coordinates may name guides, which are
 * evaluated for the size the shape has in the file, `size`. Multiple `<a:path>`
 * elements are concatenated into one command list (each begins with its own
 * `moveTo`), and `parts` tells them apart where they paint differently or
 * would cut holes into each other. PowerPoint fills by the even-odd rule: a
 * contour within another one is a hole whichever way it runs. (A leading
 * `moveTo` per `<a:path>` is assumed, as PowerPoint always emits one.)
 *
 * Supports the segment kinds real-world decks use: `moveTo`, `lnTo`,
 * `quadBezTo`, `cubicBezTo`, `arcTo`, `close`. `arcTo` is reduced to a
 * centre-parametrised elliptical arc by deriving the centre from the
 * current point. Returns `undefined` when there is no usable geometry.
 */
export function parseCustGeomPath(
  custGeom: Element,
  size: Extent = { w: 0, h: 0 },
): FreeformPath | undefined {
  const pathLst = child(custGeom, 'pathLst');
  if (!pathLst) return undefined;

  const guides = parseGuides(custGeom, size);
  const commands: FreeformCommand[] = [];
  const parts: FreeformPart[] = [];
  for (const path of children(pathLst, 'path')) {
    const own = parsePath(path, size, guides);
    // Only a `moveTo` or nothing paints nothing.
    if (!own.some((cmd) => cmd.c !== 'M' && cmd.c !== 'Z')) continue;
    for (const cmd of own) commands.push(cmd);
    const fill = FILL_MODES.find((mode) => mode === attr(path, 'fill'));
    parts.push({
      count: own.length,
      ...(fill ? { fill } : {}),
      ...(attrBool(path, 'stroke') === false ? { stroke: false } : {}),
    });
  }
  if (commands.length === 0) return undefined;

  const plain = parts.length === 1 && !parts[0].fill && parts[0].stroke !== false;
  const textRect = parseTextRect(custGeom, size, guides);
  return {
    commands,
    rule: 'evenodd',
    ...(plain ? {} : { parts }),
    ...(textRect ? { textRect } : {}),
  };
}

const FILL_MODES = ['none', 'darken', 'darkenLess', 'lighten', 'lightenLess'] as const;

/**
 * `<a:rect>` in fractions of the shape; nothing when it is all of it. We used
 * to write `100000` for the far sides, which PowerPoint reads as EMU: a file
 * that says so means the whole shape.
 */
function parseTextRect(custGeom: Element, size: Extent, guides: Guides): FreeformPath['textRect'] {
  const rect = child(custGeom, 'rect');
  if (!rect || !(size.w > 0) || !(size.h > 0)) return undefined;
  const sides = ['l', 't', 'r', 'b'].map((name) => attr(rect, name));
  if (sides.join() === '0,0,100000,100000') return undefined;
  const [l, t, r, b] = sides.map((v, i) => {
    const value = guides(v);
    return value === undefined ? undefined : value / (i % 2 ? size.h : size.w);
  });
  if (l === undefined || t === undefined || r === undefined || b === undefined || l > r || t > b) return undefined;
  const full = Math.max(Math.abs(l), Math.abs(t), Math.abs(r - 1), Math.abs(b - 1)) < 1e-4;
  return full ? undefined : { l, t, r, b };
}

/**
 * Site `idx` of the `<a:cxnLst>`, in fractions of the shape. `undefined` when
 * the list lacks it or it cannot be placed.
 */
export function parseCustGeomSite(custGeom: Element, size: Extent, idx: number): ConnectionSite | undefined {
  const cxnLst = child(custGeom, 'cxnLst');
  const cxn = cxnLst && children(cxnLst, 'cxn')[idx];
  const pos = cxn && child(cxn, 'pos');
  if (!pos || !(size.w > 0) || !(size.h > 0)) return undefined;
  const guides = parseGuides(custGeom, size);
  const [x, y, ang] = [guides(attr(pos, 'x')), guides(attr(pos, 'y')), guides(attr(cxn, 'ang')) ?? 0];
  if (x === undefined || y === undefined) return undefined;
  const angle = angToRad(ang);
  return { x: x / size.w, y: y / size.h, angle: Math.atan2(Math.sin(angle), Math.cos(angle)) };
}

function parsePath(path: Element, size: Extent, guides: Guides): FreeformCommand[] {
  const commands: FreeformCommand[] = [];
  // An axis without a size of its own is the shape's; one the shape has none
  // of either (a level line) has nothing to scale.
  const w = Math.max(attrInt(path, 'w') ?? 0, 0) || size.w || 1;
  const h = Math.max(attrInt(path, 'h') ?? 0, 0) || size.h || 1;
  const nx = (x: number) => x / w;
  const ny = (y: number) => y / h;
  const points = (seg: Element, count: number): Pt[] | undefined => {
    const pts = children(seg, 'pt').slice(0, count).flatMap((el) => {
      const [x, y] = [guides(attr(el, 'x')), guides(attr(el, 'y'))];
      return x === undefined || y === undefined ? [] : [{ x, y }];
    });
    return pts.length === count ? pts : undefined;
  };
  // Current point in path-space px, needed to centre-parametrise arcs.
  let cur: Pt = { x: 0, y: 0 };
  let start = cur;

  for (const seg of elementChildren(path)) {
    switch (seg.localName) {
      case 'moveTo':
      case 'lnTo': {
        const [p] = points(seg, 1) ?? [];
        if (!p) break;
        cur = p;
        if (seg.localName === 'moveTo') start = p;
        commands.push({ c: seg.localName === 'moveTo' ? 'M' : 'L', x: nx(p.x), y: ny(p.y) });
        break;
      }
      case 'quadBezTo': {
        const pts = points(seg, 2);
        if (!pts) break;
        const [c, end] = pts;
        cur = end;
        commands.push({ c: 'Q', x1: nx(c.x), y1: ny(c.y), x: nx(end.x), y: ny(end.y) });
        break;
      }
      case 'cubicBezTo': {
        const pts = points(seg, 3);
        if (!pts) break;
        const [c1, c2, end] = pts;
        cur = end;
        commands.push({
          c: 'C',
          x1: nx(c1.x),
          y1: ny(c1.y),
          x2: nx(c2.x),
          y2: ny(c2.y),
          x: nx(end.x),
          y: ny(end.y),
        });
        break;
      }
      case 'arcTo': {
        const [wR, hR, stAng, swAng] = ['wR', 'hR', 'stAng', 'swAng'].map((name) => guides(attr(seg, name)));
        if (wR === undefined || hR === undefined || stAng === undefined || swAng === undefined) break;
        // A negative radius is malformed and would make
        // `Path2D.ellipse` throw at render time, so
        // skip the segment rather than poison the whole shape's paint.
        if (wR < 0 || hR < 0) break;
        const from = angToRad(stAng);
        // More than a full turn draws the same line again.
        const turn = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, angToRad(swAng)));
        const flat = wR === 0 || hR === 0;
        const t0 = flat ? from : ellipseParameter(from, wR, hR);
        const sweep = flat ? turn : ellipseParameter(from + turn, wR, hR) - t0;
        // Derive the ellipse centre so it passes through the current
        // point at angle `start` (OOXML's arcTo is relative to the pen).
        const cx = cur.x - wR * Math.cos(t0);
        const cy = cur.y - hR * Math.sin(t0);
        const end = { x: cx + wR * Math.cos(t0 + sweep), y: cy + hR * Math.sin(t0 + sweep) };
        const moves = end.x !== cur.x || end.y !== cur.y;
        cur = end;
        if (!flat) {
          commands.push({ c: 'A', cx: nx(cx), cy: ny(cy), rx: wR / w, ry: hR / h, start: t0, sweep });
        } else if (moves) {
          // The corner of a rounded shape without rounding.
          commands.push({ c: 'L', x: nx(end.x), y: ny(end.y) });
        }
        break;
      }
      case 'close':
        commands.push({ c: 'Z' });
        cur = start;
        break;
    }
  }
  return commands;
}
