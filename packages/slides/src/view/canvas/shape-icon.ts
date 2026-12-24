import type { ShapeKind } from '../../model/element';
import type { FrameSize } from './shapes/builder';
import { presetPath } from './shapes/preset';

const STROKE_WIDTH = 1.0;
const PADDING = 1;

/**
 * For picker-icon rendering of callouts, fall back to the bubble
 * shape only — the tail and the small thought-bubble circles do not
 * fit at 24×24 and make the preview unrecognizable. The proxy maps
 * each callout to its closest "bubble-only" basic shape; the slide
 * canvas still renders the full callout (tail + bubbles) at full
 * size unchanged.
 */
const CALLOUT_BUBBLE_PROXY: Partial<Record<ShapeKind, ShapeKind>> = {
  wedgeRectCallout: 'rect',
  wedgeRoundRectCallout: 'roundRect',
  wedgeEllipseCallout: 'ellipse',
  cloudCallout: 'cloud',
};

/**
 * Paint a shape outline at icon size into the supplied context. Used
 * by the toolbar's Shape ▾ picker so previews track the preset
 * definitions without a separate icon asset. Caller is expected to
 * have set `ctx.strokeStyle` to currentColor (or the desired colour)
 * before calling.
 */
export function renderShapeIcon(
  kind: ShapeKind,
  ctx: CanvasRenderingContext2D,
  size: FrameSize,
): void {
  const inset = PADDING + STROKE_WIDTH / 2;
  const w = Math.max(0, size.w - inset * 2);
  const h = Math.max(0, size.h - inset * 2);
  ctx.save();
  try {
    ctx.translate(inset, inset);
    ctx.lineWidth = STROKE_WIDTH;
    ctx.lineJoin = 'round';
    const iconKind = CALLOUT_BUBBLE_PROXY[kind] ?? kind;
    ctx.stroke(presetPath(iconKind, 'stroke', { w, h }));
  } finally {
    ctx.restore();
  }
}
