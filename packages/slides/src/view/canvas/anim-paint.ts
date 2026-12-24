import type { AnimState } from '../../anim/state';
import type { Rect } from '@wafflebase/core/geometry';

/** Stands in for a clip's infinite end; canvas paths take finite numbers only. */
const FAR = 1e6;

const finite = (v: number): number => Math.max(-FAR, Math.min(FAR, v));

/**
 * Run `paint` in the state an animation gives what stands in `box`. Without one
 * the context stays untouched, so a static paint is the same as before.
 */
export function withAnimState(
  ctx: CanvasRenderingContext2D,
  state: AnimState | undefined,
  box: Rect | undefined,
  paint: () => void,
): void {
  if (state?.hidden) return;
  const moves =
    !!state &&
    (state.opacity !== 1 ||
      state.scale !== 1 ||
      state.dx !== 0 ||
      state.dy !== 0 ||
      state.rotation !== 0 ||
      !!state.clips?.length);
  if (!moves || !box) return paint();
  ctx.save();
  try {
    ctx.globalAlpha *= state.opacity;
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
    ctx.translate(-cx, -cy);
    paint();
  } finally {
    ctx.restore();
  }
}
