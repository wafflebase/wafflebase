import type { ColorResolver, StoredColor } from '../model/color.js';
import { resolveStoredColor } from '../model/color.js';
import type { TextEffects } from '../model/run-extras.js';
import { ptToPx } from './theme.js';

/** Draws a run's glyphs: filled, or stroked along their edges. */
export type GlyphPainter = (mode: 'fill' | 'stroke') => void;

/** What a color standing for more than a solid paints with. */
export type RunPaint = CanvasGradient | CanvasPattern;

/** Far enough to push the caster of a shadow off any canvas. */
const OFFSCREEN_SHIFT = 20_000;

/** Set up the outline of `effects`. False when it has none to paint. */
function setOutline(
  ctx: CanvasRenderingContext2D,
  { outline }: TextEffects,
  resolve: ColorResolver,
): boolean {
  const color = outline && resolveStoredColor(resolve, outline.color);
  if (!color) return false;
  ctx.strokeStyle = color;
  ctx.lineWidth = ptToPx(outline.width);
  ctx.lineJoin = 'round';
  return true;
}

/** The glyphs themselves: their inside unless hollow, then their outline. */
export function paintGlyphs(
  ctx: CanvasRenderingContext2D,
  effects: TextEffects | undefined,
  resolve: ColorResolver,
  draw: GlyphPainter,
  outlinePaint?: RunPaint,
): void {
  if (!effects?.hollow) draw('fill');
  if (!effects?.outline) return;
  ctx.save();
  if (setOutline(ctx, effects, resolve)) {
    if (outlinePaint) ctx.strokeStyle = outlinePaint;
    draw('stroke');
  }
  ctx.restore();
}

/**
 * What lies under the glyphs: the glow, then the shadow. Painted for a whole
 * body before any of its text, so one word's shadow never covers the next.
 */
export function paintUnderGlyphs(
  ctx: CanvasRenderingContext2D,
  effects: TextEffects,
  resolve: ColorResolver,
  draw: GlyphPainter,
): void {
  const { glow, shadow } = effects;
  if (glow) {
    // Half of the radius as solid width, the other half as its falloff.
    castOnly(ctx, glow.color, glow.radius, 0, 0, resolve, () => {
      ctx.lineWidth = ptToPx(glow.radius);
      ctx.lineJoin = 'round';
      draw('fill');
      draw('stroke');
    });
  }
  if (shadow) {
    castOnly(ctx, shadow.color, shadow.blur, shadow.dx, shadow.dy, resolve, () => {
      if (!effects.hollow) draw('fill');
      if (setOutline(ctx, effects, () => '#000000')) draw('stroke');
    });
  }
}

/**
 * Cast the shadow of what `draw` paints without painting it: the caster goes
 * beyond the canvas and the shadow is offset back. Shadow lengths are in
 * device px, so they take on the canvas transform here.
 */
function castOnly(
  ctx: CanvasRenderingContext2D,
  color: StoredColor,
  blurPt: number,
  dxPt: number,
  dyPt: number,
  resolve: ColorResolver,
  draw: () => void,
): void {
  const css = resolveStoredColor(resolve, color);
  // Absent in a context without transforms (tests, server): no effect there.
  const m = ctx.getTransform?.();
  if (!css || !m) return;
  const dx = ptToPx(dxPt);
  const dy = ptToPx(dyPt);
  ctx.save();
  ctx.setTransform(m.a, m.b, m.c, m.d, m.e - OFFSCREEN_SHIFT, m.f);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.shadowColor = css;
  ctx.shadowBlur = ptToPx(blurPt) * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  ctx.shadowOffsetX = OFFSCREEN_SHIFT + m.a * dx + m.c * dy;
  ctx.shadowOffsetY = m.b * dx + m.d * dy;
  draw();
  ctx.restore();
}
