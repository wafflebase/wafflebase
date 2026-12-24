import type { ConnectorElement } from '../../model/connector';
import type { Element, ShapeStroke } from '../../model/element';
import { type Theme } from '../../model/theme';
import { applyStroke, resetStroke, resolveFillStyle, type PaintBox } from './render-context';
import { drawLineWithHeads } from './arrowhead-renderer';
import { buildConnectorPath } from './connector-frame';
import { connectorEnds, pathCurves, type SegmentPath } from './routing';

/**
 * What a connector is painted with when it carries no `stroke` of its
 * own — a visible 2px line in the theme's text color, not nothing.
 *
 * That absence is common rather than exotic: PPTX import omits `stroke`
 * whenever a connector's `<a:ln>` has no `<a:solidFill>`, which is the
 * normal shape of a PowerPoint connector whose color comes from
 * `<p:style><a:lnRef>`.
 *
 * Exported so the toolbar reports what the canvas actually draws. A
 * picker reading the raw `undefined` would tell the user "no border"
 * about a line they can plainly see.
 */
export const DEFAULT_CONNECTOR_STROKE: ShapeStroke = {
  color: { kind: 'role', role: 'text' },
  width: 2,
};

/**
 * Draws a connector by resolving its endpoints, routing the path between
 * them (straight / elbow polyline / cubic bezier), stroking the path, and
 * finally drawing arrowheads aligned with the path-local tangent at each
 * endpoint.
 *
 * Endpoints are already in world coordinates, so the caller MUST NOT apply
 * the per-element frame transform — `drawConnector` paints into the slide-
 * logical coordinate space directly.
 */
export function drawConnector(
  ctx: CanvasRenderingContext2D,
  el: ConnectorElement,
  elements: ReadonlyMap<string, Element>,
  theme: Theme,
): void {
  const path = buildConnectorPath(el, elements);

  const stroke = el.stroke ?? DEFAULT_CONNECTOR_STROKE;
  const box = pathBox(path);
  const drawLine = () => {
    applyStroke(ctx, stroke, theme, box);
    ctx.beginPath();
    const curves = pathCurves(path);
    if (curves) {
      ctx.moveTo(curves[0].p0.x, curves[0].p0.y);
      for (const { c1, c2, p1 } of curves) ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p1.x, p1.y);
    } else {
      const { points } = path as SegmentPath;
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
    }
    ctx.stroke();
    // Reset before the arrowheads: they are solid regardless of the line's
    // dash, and `element-renderer` calls us with no surrounding
    // save()/restore(), so a leaked pattern would reach every element
    // painted after this connector.
    resetStroke(ctx);
  };

  // Arrowheads use the path-local tangent at each endpoint, pointing AWAY
  // from the connector body so the tip lands on the endpoint and the base
  // extends back along the path.
  drawLineWithHeads(
    ctx,
    connectorEnds(path),
    el.arrowheads,
    stroke.width,
    () => resolveFillStyle(ctx, stroke.color, theme, box.w, box.h, box.x, box.y),
    drawLine,
  );
}

/** What a gradient spans: the box of the line's points, as PowerPoint's frame. */
function pathBox(path: ReturnType<typeof buildConnectorPath>): PaintBox {
  const pts = pathCurves(path)?.flatMap((c) => [c.p0, c.p1]) ?? (path as SegmentPath).points;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
