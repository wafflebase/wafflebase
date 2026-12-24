import {
  invert,
  isPlainShadow,
  multiply,
  readEffects,
  shadowMatrix,
  type Affine,
} from '../../model/effects';
import type { DropShadow, Effects } from '../../model/element';
import type { Theme } from '../../model/theme';
import { clearShadow, colorWithAlpha } from './effects-renderer';
import { recordsLinks } from './link-recorder';
import { blankCanvas, createLayer, drawLayer, type PaintLayer } from './paint-layer';
import { resolveStrokeColor } from './render-context';

/**
 * Effects made from the silhouette of whatever a callback paints, so that
 * shapes, pictures, text and groups share them. Only drawing calls are used,
 * no pixels are read back: a picture from another origin would forbid it.
 */

type Shade = Pick<DropShadow, 'color' | 'opacity' | 'blur'>;

/** Far enough to push what casts a shadow off any canvas. */
const OFFSCREEN_SHIFT = 20_000;

/**
 * Paint the shadow of `source` alone, drawn through `m`, in device pixels:
 * its silhouette in one color, blurred by `blur` pixels. The canvas's shadow
 * is the one blur every browser has (Safari has no `ctx.filter`).
 */
function cast(
  target: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  m: Affine,
  color: string,
  blur: number,
  op: GlobalCompositeOperation = 'source-over',
): void {
  target.save();
  target.globalCompositeOperation = op;
  target.setTransform(m.a, m.b, m.c, m.d, m.e - OFFSCREEN_SHIFT, m.f);
  target.shadowColor = color;
  target.shadowBlur = blur;
  target.shadowOffsetX = OFFSCREEN_SHIFT;
  target.shadowOffsetY = 0;
  target.drawImage(source, 0, 0);
  target.restore();
}

const scaling = (s: number): Affine => ({ a: s, b: 0, c: 0, d: s, e: 0, f: 0 });

const shadeColor = (s: Pick<Shade, 'color' | 'opacity'>, theme: Theme): string =>
  colorWithAlpha(resolveStrokeColor(s.color, theme), s.opacity);

/** A blur this wide in pixels hides that its source was drawn coarser. */
const SOFT_PIXELS = 8;
const MAX_DENSITY = 4;
/** Doublings that make a silhouette opaque: 5% opacity becomes 96%. */
const SOLID_STEPS = 6;
type Mask = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; scale: number };

function solidify({ canvas, ctx }: Pick<Mask, 'canvas' | 'ctx'>): void {
  for (let i = 0; i < SOLID_STEPS; i++) ctx.drawImage(canvas, 0, 0);
}

/** An opaque copy of a layer's silhouette, or of all around it, `scale` times as large. */
function maskOf(layer: PaintLayer, scale: number, inverted: boolean): Mask | undefined {
  const { width, height } = layer.canvas;
  const solid = blankCanvas(width * scale, height * scale);
  if (!solid) return undefined;
  solid.ctx.drawImage(layer.canvas, 0, 0, width * scale, height * scale);
  solidify(solid);
  if (!inverted) return { ...solid, scale };
  const around = blankCanvas(width * scale, height * scale);
  if (!around) return undefined;
  around.ctx.fillStyle = '#000000';
  around.ctx.fillRect(0, 0, around.canvas.width, around.canvas.height);
  around.ctx.globalCompositeOperation = 'destination-out';
  around.ctx.drawImage(solid.canvas, 0, 0);
  return { ...around, scale };
}

/**
 * How many standard deviations outside a straight edge a blur has faded so far
 * that {@link solidify} just brings it back to one half.
 */
const SOLID_REACH = 2.3;

/**
 * Widen a mask by `radius` of its pixels on all sides: blurred, then made
 * opaque as far out as that. Rounds corners, as a circle drawn along the
 * outline would.
 */
function widen(mask: Mask, radius: number): Mask {
  const wide = blankCanvas(mask.canvas.width, mask.canvas.height);
  if (!wide) return mask;
  // A canvas blurs by half of `shadowBlur`.
  cast(wide.ctx, mask.canvas, scaling(1), '#000000', (2 * radius) / SOLID_REACH);
  solidify(wide);
  return { ...wide, scale: mask.scale };
}

/**
 * The silhouette widened by half of `radius` device pixels, or what surrounds
 * it. Blurred by the other half it passes from full to nothing over `radius`,
 * outside the outline for a glow and inside it for a soft edge. ECMA-376 gives
 * only the radius; halving it is LibreOffice's way too.
 */
function haloMask(layer: PaintLayer, radius: number, inverted: boolean): Mask | undefined {
  const scale = Math.min(1, SOFT_PIXELS / radius);
  const mask = maskOf(layer, scale, inverted);
  return mask && widen(mask, (radius / 2) * scale);
}

/** How the effects are to be painted; see {@link paintWithEffects}. */
export type EffectOptions = {
  /** How far the body paints beyond its box. */
  overhang?: number;
  /** Flips in effect, the element's own and those of its groups. */
  mirror?: { h: boolean; v: boolean };
  /** The body is one drawing call, which can cast a plain shadow by itself. */
  single?: boolean;
};

/**
 * Paint `body`, in the coordinates of `ctx`, with the stored `effects`: first
 * the drop shadow and the glow, on top the body, shaded and faded. `body` may
 * be called twice. Returns `false`, having painted nothing, when `effects` has
 * none of these or there is no canvas to make them on. A reflection is not
 * among them.
 */
export function paintWithEffects(
  ctx: CanvasRenderingContext2D,
  size: { w: number; h: number },
  effects: unknown,
  theme: Theme,
  body: (target: CanvasRenderingContext2D) => void,
  { overhang = 0, mirror, single }: EffectOptions = {},
): boolean {
  const e = readEffects(effects);
  if (!e || !ctx.getTransform || recordsLinks(ctx)) return false;
  const { shadow, glow, innerShadow, softEdge } = e;
  const m = ctx.getTransform();
  const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  if (!(scale > 0)) return false;

  if (single && shadow && isPlainShadow(shadow) && !glow && !innerShadow && !softEdge) {
    const { e: dx, f: dy } = shadowMatrix(shadow, size, m, mirror);
    ctx.shadowColor = shadeColor(shadow, theme);
    ctx.shadowBlur = shadow.blur * scale;
    ctx.shadowOffsetX = dx;
    ctx.shadowOffsetY = dy;
    body(ctx);
    clearShadow(ctx);
    return true;
  }

  // Room for the glow to widen, and for the shades cast from outside.
  const reach = Math.max(
    glow?.radius ?? 0,
    softEdge?.radius ?? 0,
    innerShadow ? innerShadow.distance + 2 * innerShadow.blur : 0,
  );
  // A canvas has no way to fade over a pixel or two, as in a thumbnail, but
  // on a finer layer it is more of them.
  const soft = softEdge ? softEdge.radius * scale : SOFT_PIXELS;
  const density = soft > 0 ? Math.max(1, Math.min(MAX_DENSITY, SOFT_PIXELS / soft)) : 1;
  const layer = createLayer(ctx, size, overhang + reach, density);
  if (!layer) return false;
  body(layer.ctx);
  const place = invert(layer.fromDevice)!;
  const pixel = layer.fromDevice.a;

  const halo = glow && haloMask(layer, glow.radius * scale * pixel, false);
  if (innerShadow) shadeInside(layer, innerShadow, scale * pixel, m, mirror, theme);
  if (softEdge) {
    const radius = softEdge.radius * scale * pixel;
    const around = haloMask(layer, radius, true);
    if (around) {
      cast(layer.ctx, around.canvas, scaling(1 / around.scale), '#000000', radius / 2, 'destination-out');
    }
  }
  if (shadow) {
    const at = multiply(shadowMatrix(shadow, size, m, mirror), place);
    cast(ctx, layer.canvas, at, shadeColor(shadow, theme), shadow.blur * scale);
  }
  if (glow && halo) {
    const at = multiply(place, scaling(1 / halo.scale));
    cast(ctx, halo.canvas, at, shadeColor(glow, theme), (glow.radius * scale) / 2);
  }
  // Straight onto the target where nothing cuts into the body: it stays sharp
  // on a coarse layer, and what leaves the layer is not lost.
  if (innerShadow || softEdge) drawLayer(ctx, layer);
  else body(ctx);
  return true;
}

/** The shadow of everything around the silhouette, falling into it. */
function shadeInside(
  layer: PaintLayer,
  shade: NonNullable<Effects['innerShadow']>,
  scale: number,
  m: Affine,
  mirror: EffectOptions['mirror'],
  theme: Theme,
): void {
  const around = maskOf(layer, 1, true);
  if (!around) return;
  const { e: dx, f: dy } = shadowMatrix(
    { ...shade, rotWithShape: true, scaleX: 1, scaleY: 1, align: 'tl' },
    { w: 0, h: 0 },
    multiply(layer.fromDevice, m),
    mirror,
  );
  const at = { a: 1, b: 0, c: 0, d: 1, e: dx, f: dy };
  cast(layer.ctx, around.canvas, at, shadeColor(shade, theme), shade.blur * scale, 'source-atop');
}
