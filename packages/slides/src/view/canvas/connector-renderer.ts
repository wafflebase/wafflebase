import type { ConnectorElement } from '../../model/connector';
import type { Rect } from '@wafflebase/core/geometry';
import { lineBounds, pointBounds } from '../../model/arrowhead';
import { checkedEffects } from '../../model/effects';
import type { Effects, Element, ShapeStroke } from '../../model/element';
import { type Theme } from '../../model/theme';
import { resolveFillStyle } from './render-context';
import { drawLineWithHeads } from './arrowhead-renderer';
import { buildConnectorPath } from './connector-frame';
import { applyShadow, clearShadow, paintReflection } from './effects-renderer';
import { connectorEnds, pathCurves, pathPoints, type ConnectorPath, type SegmentPath } from './routing';
import { paintWithEffects } from './silhouette-effects';
import { strokeLine } from './stroke-renderer';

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
  const trace = (target: CanvasRenderingContext2D) => {
    const curves = pathCurves(path);
    if (curves) {
      target.moveTo(curves[0].p0.x, curves[0].p0.y);
      for (const { c1, c2, p1 } of curves) target.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p1.x, p1.y);
    } else {
      (path as SegmentPath).points.forEach((p, i) => (i === 0 ? target.moveTo(p.x, p.y) : target.lineTo(p.x, p.y)));
    }
  };

  // Arrowheads use the path-local tangent at each endpoint, pointing AWAY
  // from the connector body so the tip lands on the endpoint and the base
  // extends back along the path. They are solid whatever the line is.
  const ends = connectorEnds(path);
  const points = pathPoints(path);
  const paint = (target: CanvasRenderingContext2D) =>
    drawLineWithHeads(
      target,
      ends,
      el.arrowheads,
      stroke.width,
      () => resolveFillStyle(target, stroke.color, theme, box.w, box.h, box.x, box.y),
      () => strokeLine(target, stroke, trace, points, theme, box),
    );
  const effects = checkedEffects(el.effects);
  if (effects) {
    paintLineEffects(ctx, effects, theme, lineBounds(points, ends, el.arrowheads, stroke.width), paint);
  } else {
    paint(ctx);
  }
}

/**
 * Paint `body`, which draws in the coordinates of `ctx`, with effects. Those
 * are made for a box at the origin.
 */
function paintLineEffects(
  ctx: CanvasRenderingContext2D,
  effects: Effects,
  theme: Theme,
  { x, y, ...size }: Rect,
  body: (target: CanvasRenderingContext2D) => void,
): void {
  const inBox = (target: CanvasRenderingContext2D) => {
    target.save();
    target.translate(-x, -y);
    body(target);
    target.restore();
  };
  // The bounds are those of the paint; half a pixel of it may be beyond.
  const paint = (target: CanvasRenderingContext2D) => paintWithEffects(target, size, effects, theme, inBox, { overhang: 1 });
  ctx.save();
  ctx.translate(x, y);
  if (!paint(ctx)) {
    if (effects.shadow) applyShadow(ctx, effects.shadow, theme);
    inBox(ctx);
    clearShadow(ctx);
  }
  if (effects.reflection) paintReflection(ctx, size, effects.reflection, inBox);
  ctx.restore();
}

/** What a gradient spans: the box of the line's points, as PowerPoint's frame. */
function pathBox(path: ConnectorPath): Rect {
  return pointBounds(pathCurves(path)?.flatMap((c) => [c.p0, c.p1]) ?? (path as SegmentPath).points);
}
