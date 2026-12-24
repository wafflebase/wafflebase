import { stateInBox, type AnimState } from '../../anim/state';
import type { Region } from '../../anim/reveal';
import type { Rect } from '@wafflebase/core/geometry';

/** Stands in for a clip's infinite end; canvas paths take finite numbers only. */
const FAR = 1e6;

const finite = (v: number): number => Math.max(-FAR, Math.min(FAR, v));

/**
 * `region` of `box` as a path to clip to. The sides of a rectangle that lie on
 * the box go on outwards, so that an outline or a shadow shows with them.
 */
export function regionPath(ctx: CanvasRenderingContext2D, region: Region, box: Rect): CanvasFillRule {
  ctx.beginPath();
  if (region.inverted) ctx.rect(-FAR, -FAR, 2 * FAR, 2 * FAR);
  const out = (v: number): number => (v <= 0 ? -FAR : v >= 1 ? FAR : v);
  for (const p of region.polygons) {
    const isRect = p.length === 8 && p[0] === p[6] && p[1] === p[3];
    for (let i = 0; i < p.length; i += 2) {
      const x = finite(box.x + (isRect ? out(p[i]) : p[i]) * box.w);
      const y = finite(box.y + (isRect ? out(p[i + 1]) : p[i + 1]) * box.h);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  return region.inverted ? 'evenodd' : 'nonzero';
}

/**
 * Run `paint` in the state an animation gives what stands in `box`. Without one
 * the context stays untouched, so a static paint is the same as before.
 */
export function withAnimState(
  ctx: CanvasRenderingContext2D,
  given: AnimState | undefined,
  box: Rect | undefined,
  paint: () => void,
): void {
  if (given?.hidden) return;
  const state = given && box ? stateInBox(given, box) : given;
  const [sx, sy] = state?.stretch ?? [1, 1];
  const moves =
    !!state &&
    (state.opacity !== 1 ||
      state.scale !== 1 ||
      state.dx !== 0 ||
      state.dy !== 0 ||
      state.rotation !== 0 ||
      sx !== 1 ||
      sy !== 1 ||
      !!state.shear ||
      !!state.masks?.length ||
      !!state.clips?.length);
  if (!moves || !box) return paint();
  // Nothing of a flat object shows, and the context could not be turned back.
  if (state.opacity <= 0 || state.scale * sx === 0 || state.scale * sy === 0) return;
  ctx.save();
  try {
    ctx.globalAlpha *= state.opacity;
    if (state.window) {
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.w, box.h);
      ctx.clip();
    }
    ctx.translate(state.dx, state.dy);
    for (const { axis, spans } of state.clips ?? []) {
      ctx.beginPath();
      for (const [from, to] of spans) {
        const [start, size] = axis === 'x' ? [box.x, box.w] : [box.y, box.h];
        const a = finite(start + from * size);
        const length = finite(start + to * size) - a;
        if (axis === 'x') ctx.rect(a, -FAR, length, 2 * FAR);
        else ctx.rect(-FAR, a, 2 * FAR, length);
      }
      ctx.clip();
    }
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    ctx.translate(cx, cy);
    ctx.scale(state.scale, state.scale);
    ctx.rotate(state.rotation);
    if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
    if (state.shear) ctx.transform(1, 0, state.shear, 1, 0, 0);
    ctx.translate(-cx, -cy);
    for (const mask of state.masks ?? []) {
      const rule = regionPath(ctx, mask, box);
      ctx.clip(rule);
    }
    paint();
  } finally {
    ctx.restore();
  }
}
