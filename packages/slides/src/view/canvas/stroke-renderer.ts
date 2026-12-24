import type { ShapeKind, Stroke } from '../../model/element';
import type { Point } from '@wafflebase/core/geometry';
import { pointBounds } from '../../model/arrowhead';
import { paintOverhang } from '../../model/effects';
import { compoundGaps, strokePasses } from '../../model/stroke-compound';
import type { Theme } from '../../model/theme';
import { createLayer, drawLayer } from './paint-layer';
import { applyStroke, resetStroke, type PaintBox } from './render-context';

/** Beyond any slide or board coordinate. */
const FAR = 1e6;

/** What a line follows, besides its path. */
export type StrokeOptions = {
  /** The outline has loose ends, so that it has no inside. */
  open?: boolean;
  /** How the outline fills, which tells its inside. */
  rule?: CanvasFillRule;
  /** Corner style of a stroke that names none. */
  join?: CanvasLineJoin;
  /** The kind of shape, when some reach out of their box. */
  kind?: ShapeKind;
};

/**
 * Stroke `path` with a stored {@link Stroke}. Joins default to round (they
 * keep concave corners — plus / mathPlus inner notches — from sprouting
 * miter spikes).
 *
 * The line state is reset afterward. That reset is load-bearing,
 * not hygiene: `element-renderer` paints a shape's inline text inside the
 * same `save()` scope as its geometry, so a leaked pattern would dash the
 * text's underline and strikethrough.
 */
export function strokeShapePath(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  path: Path2D,
  theme: Theme,
  box: PaintBox,
  { open = false, rule = 'nonzero', join = 'round', kind }: StrokeOptions = {},
): void {
  const passes = strokePasses(stroke, !open);
  const layer = passes && createLayer(ctx, box, paintOverhang(box, { stroke, kind }));
  if (!layer) {
    applyStroke(ctx, stroke, theme, box, join);
    ctx.stroke(path);
    resetStroke(ctx);
    return;
  }
  const target = layer.ctx;
  for (const { width, erase, side } of passes) {
    target.save();
    if (side === 'in') target.clip(path, rule);
    if (side === 'out') {
      const outside = new Path2D();
      outside.rect(-FAR, -FAR, 2 * FAR, 2 * FAR);
      outside.addPath(path);
      target.clip(outside, 'evenodd');
    }
    applyStroke(target, stroke, theme, box, join);
    target.lineWidth = width * stroke.width;
    if (erase) {
      target.globalCompositeOperation = 'destination-out';
      target.strokeStyle = '#000000';
      target.lineCap = 'butt';
      target.setLineDash([]);
    }
    target.stroke(path);
    target.restore();
  }
  drawLayer(ctx, layer);
}

/** The same for an open line that runs through `points`; `trace` draws its path. */
export function strokeLine(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  trace: (target: CanvasRenderingContext2D) => void,
  points: readonly Point[],
  theme: Theme,
  box: PaintBox,
): void {
  const gaps = compoundGaps(stroke, points);
  // Not `box`, which has only the ends of a curve.
  const layer = gaps && createLayer(ctx, pointBounds(points), 2 * stroke.width);
  const target = layer?.ctx ?? ctx;
  applyStroke(target, stroke, theme, box);
  target.beginPath();
  trace(target);
  target.stroke();
  resetStroke(target);
  if (!layer) return;
  target.globalCompositeOperation = 'destination-out';
  target.strokeStyle = '#000000';
  for (const { points: gap, width } of gaps!) {
    target.lineWidth = width;
    target.beginPath();
    gap.forEach((p, i) => (i === 0 ? target.moveTo(p.x, p.y) : target.lineTo(p.x, p.y)));
    target.stroke();
  }
  drawLayer(ctx, layer);
}
