import type { ShapeKind, Stroke } from '../../model/element';
import { strokePasses } from '../../model/stroke-compound';
import { paintOverhang } from '../../model/effects';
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
