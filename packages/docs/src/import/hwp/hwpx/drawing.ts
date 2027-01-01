/**
 * HWPX drawing-object geometry (`hp:rect`, `hp:ellipse`, `hp:arc`,
 * `hp:line`, `hp:connectLine`, `hp:polygon`, `hp:curve`) → `HwpDrawItem[]`.
 *
 * Reads the shape's `hp:renderingInfo` matrices, `hp:lineShape` and
 * `hc:fillBrush`, and its primitive points, then hands them to the shared
 * helpers in `../drawing.ts`. Element and attribute names follow rhwp (MIT)
 * `src/parser/hwpx/section.rs` (`parse_shape_object`, `parse_line_shape_attr`,
 * `parse_rendering_info`).
 */
import {
  arcPath,
  curvePath,
  elbowPath,
  ellipsePath,
  hasExtent,
  linePath,
  polygonPath,
  rectPath,
  renderingMatrix,
  sizeMatrix,
  strokeFromAttr,
  transformPath,
  type Matrix,
  type Point,
} from '../drawing.js';
import type { HwpDrawItem, HwpPathOp, HwpShapeStroke } from '../ir.js';
import { attr, boolAttr, child, children, elementChildren, intAttr, localName, numAttr, parseColor, signedAttr } from './xml.js';

/** OWPML line style → HWP line-type code (DASH and DOT swapped vs. their names, as in rhwp). */
const LINE_CODES: Record<string, number> = {
  NONE: 0, SOLID: 1, DOT: 2, DASH: 3, DASH_DOT: 4, DASH_DOT_DOT: 5, LONG_DASH: 6, CIRCLE: 7,
  DOUBLE_SLIM: 8, SLIM_THICK: 9, THICK_SLIM: 10, SLIM_THICK_SLIM: 11,
};

const ARROW_CODES: Record<string, number> = {
  ARROW: 1, SPEAR: 2, CONCAVE_ARROW: 3,
  FILLED_DIAMOND: 4, EMPTY_DIAMOND: 4, FILLED_CIRCLE: 5, EMPTY_CIRCLE: 5, FILLED_BOX: 6, EMPTY_BOX: 6,
};

const ARROW_SIZES: Record<string, number> = {
  SMALL_SMALL: 0, SMALL_MEDIUM: 1, SMALL_LARGE: 2, SMALL_BIG: 2,
  MEDIUM_SMALL: 3, MEDIUM_MEDIUM: 4, MEDIUM_LARGE: 5, MEDIUM_BIG: 5,
  LARGE_SMALL: 6, BIG_SMALL: 6, LARGE_MEDIUM: 7, BIG_MEDIUM: 7, LARGE_LARGE: 8, BIG_BIG: 8,
};

/** `hp:lineShape` packed into HWP's line attribute bits (see `strokeFromAttr`). */
function lineAttr(el: Element): number {
  const style = (attr(el, 'style') ?? 'SOLID').toUpperCase();
  let bits = LINE_CODES[style] ?? 1;
  bits |= (ARROW_CODES[(attr(el, 'headStyle') ?? '').toUpperCase()] ?? 0) << 10;
  bits |= (ARROW_CODES[(attr(el, 'tailStyle') ?? '').toUpperCase()] ?? 0) << 16;
  bits |= (ARROW_SIZES[(attr(el, 'headSz') ?? '').toUpperCase()] ?? 4) << 22;
  bits |= (ARROW_SIZES[(attr(el, 'tailSz') ?? '').toUpperCase()] ?? 4) << 26;
  const truthy = (v: string | undefined) => v === '1' || v?.toLowerCase() === 'true';
  if (truthy(attr(el, 'headfill'))) bits |= 0x40000000;
  if (truthy(attr(el, 'tailfill'))) bits |= 0x80000000;
  return bits >>> 0;
}

function matrixOf(el: Element | undefined): Matrix {
  const v = (k: string, d: number) => numAttr(el, k, d);
  return [v('e1', 1), v('e2', 0), v('e3', 0), v('e4', 0), v('e5', 1), v('e6', 0)];
}

/** `hp:renderingInfo`: `transMatrix`, then `scaMatrix` / `rotMatrix` pairs. */
export function shapeMatrix(el: Element, width: number, height: number): Matrix {
  const org = child(el, 'orgSz');
  const fallback = sizeMatrix(intAttr(org, 'width', 0), intAttr(org, 'height', 0), width, height);
  const info = child(el, 'renderingInfo');
  if (!info) return fallback;
  let translation: Matrix | undefined;
  let pendingScale: Matrix | undefined;
  const pairs: (readonly [Matrix, Matrix])[] = [];
  for (const m of elementChildren(info)) {
    const name = localName(m);
    if (name === 'transMatrix') translation = matrixOf(m);
    else if (name === 'scaMatrix') pendingScale = matrixOf(m);
    else if (name === 'rotMatrix') {
      pairs.push([pendingScale ?? matrixOf(undefined), matrixOf(m)]);
      pendingScale = undefined;
    }
  }
  if (pendingScale) pairs.push([pendingScale, matrixOf(undefined)]);
  return renderingMatrix(translation ?? matrixOf(undefined), pairs) ?? fallback;
}

/** `hc:fillBrush`: a solid face colour, or a gradation's first colour. */
function fillOf(el: Element): string | undefined {
  const brush = child(el, 'fillBrush');
  if (!brush) return undefined;
  const win = child(brush, 'winBrush');
  if (win) {
    const face = parseColor(attr(win, 'faceColor'));
    if (face) return face;
  }
  const grad = child(brush, 'gradation');
  const first = grad ? child(grad, 'color') : undefined;
  return first ? parseColor(attr(first, 'value')) : undefined;
}

function pointOf(el: Element | undefined): Point {
  return [signedAttr(el, 'x', 0), signedAttr(el, 'y', 0)];
}

function primitive(el: Element, maxPoints: number): HwpPathOp[] | undefined {
  const p = (name: string) => pointOf(child(el, name));
  switch (localName(el)) {
    case 'rect':
      return rectPath([p('pt0'), p('pt1'), p('pt2'), p('pt3')], intAttr(el, 'ratio', 0));
    case 'ellipse':
      return ellipsePath(p('center'), p('ax1'), p('ax2'));
    case 'arc': {
      const type = (attr(el, 'type') ?? '').toUpperCase();
      return arcPath(p('center'), p('ax1'), p('ax2'), type === 'PIE' ? 1 : type === 'CHORD' ? 2 : 0);
    }
    case 'line':
      // As in HWP 5.0, a reversed line is stored from its far end.
      return boolAttr(el, 'isReverseHV')
        ? linePath(p('endPt'), p('startPt'))
        : linePath(p('startPt'), p('endPt'));
    case 'connectLine': {
      const control = child(el, 'controlPoints');
      const corners = control ? children(control, 'point') : [];
      const elbow = (attr(el, 'type') ?? '').toUpperCase().startsWith('STROKE');
      if (!elbow || corners.length < 2 || corners.length > maxPoints) return linePath(p('startPt'), p('endPt'));
      return elbowPath(corners.map(pointOf));
    }
    case 'polygon': {
      const pts = children(el, 'pt');
      if (pts.length > maxPoints) return undefined;
      return polygonPath(pts.map(pointOf));
    }
    case 'curve': {
      const segs = children(el, 'seg');
      if (segs.length + 1 > maxPoints) return undefined;
      const points: Point[] = [];
      const types: number[] = [];
      for (const seg of segs) {
        if (points.length === 0) points.push([signedAttr(seg, 'x1', 0), signedAttr(seg, 'y1', 0)]);
        points.push([signedAttr(seg, 'x2', 0), signedAttr(seg, 'y2', 0)]);
        types.push((attr(seg, 'type') ?? '').toUpperCase() === 'CURVE' ? 1 : 0);
      }
      return curvePath(points, types);
    }
    default:
      return undefined;
  }
}

/** A drawing object's outline (`hp:lineShape`) and fill (`hc:fillBrush`). */
export function shapeOutline(el: Element): { stroke?: HwpShapeStroke; fill?: string } {
  const lineShape = child(el, 'lineShape');
  const stroke = lineShape
    ? strokeFromAttr(lineAttr(lineShape), parseColor(attr(lineShape, 'color')), intAttr(lineShape, 'width', 0))
    : undefined;
  const name = localName(el);
  const fill = name === 'line' || name === 'connectLine' ? undefined : fillOf(el);
  return { stroke, fill };
}

/**
 * Geometry of a simple drawing object in its parent's space (the displayed
 * box at top level, the top-level group's box for a group member), or
 * `undefined` when it is not a simple shape or would draw nothing.
 */
export function shapeDrawing(el: Element, width: number, height: number, maxPoints: number): HwpDrawItem[] | undefined {
  const local = primitive(el, maxPoints);
  if (!local || !hasExtent(local)) return undefined;
  const { stroke, fill } = shapeOutline(el);
  if (!stroke && !fill) return undefined;
  const item: HwpDrawItem = { path: transformPath(local, shapeMatrix(el, width, height)) };
  if (stroke) item.stroke = stroke;
  if (fill) item.fill = fill;
  return [item];
}
