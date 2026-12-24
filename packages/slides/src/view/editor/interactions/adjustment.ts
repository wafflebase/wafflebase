import { adjustmentSpecs } from '../../canvas/shapes';
import type { AdjustmentHandle } from '../../canvas/shapes/builder';
import type { ShapeKind } from '../../../model/element';
import { slidesEditorMessages } from '../messages';

/** How close to its default an adjustment snaps: 5%, or 18 degrees. */
const SNAP = { ratio: 5_000, angle: 18 * 60_000 };

export type RotatedFrame = {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
};

/**
 * Element-local → slide-world coords. Element-local origin is the
 * frame's top-left, axes pre-rotation; slide-world is the un-rotated
 * slide coord system. Used by the overlay to paint adjustment handles
 * on rotated shapes.
 */
export function adjustmentLocalToWorld(
  frame: RotatedFrame,
  local: { x: number; y: number },
): { x: number; y: number } {
  const cx = frame.x + frame.w / 2;
  const cy = frame.y + frame.h / 2;
  const cos = Math.cos(frame.rotation);
  const sin = Math.sin(frame.rotation);
  const dx = local.x - frame.w / 2;
  const dy = local.y - frame.h / 2;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

/**
 * Slide-world → element-local coords. Inverse of
 * `adjustmentLocalToWorld`. Used by the drag loop to convert pointer
 * events into the shape's pre-rotation coord space before calling
 * `AdjustmentHandle.apply`.
 */
export function adjustmentWorldToLocal(
  frame: RotatedFrame,
  world: { x: number; y: number },
): { x: number; y: number } {
  const cx = frame.x + frame.w / 2;
  const cy = frame.y + frame.h / 2;
  const cos = Math.cos(frame.rotation);
  const sin = Math.sin(frame.rotation);
  const dx = world.x - cx;
  const dy = world.y - cy;
  return {
    x: dx * cos + dy * sin + frame.w / 2,
    y: -dx * sin + dy * cos + frame.h / 2,
  };
}

/**
 * Expand the AdjustmentSpec defaults for a shape into a full
 * adjustments array. Returns [] for shapes with no spec.
 */
export function defaultAdjustmentsFor(kind: ShapeKind): number[] {
  return adjustmentSpecs(kind).map((s) => s.defaultValue);
}

/**
 * Snap the adjustments to their defaults if every one of them is close to
 * its own (see `SNAP`).
 */
export function snapToDefaults(
  kind: ShapeKind,
  adjustments: number[],
): number[] {
  const specs = adjustmentSpecs(kind);
  const allClose = specs.every(({ defaultValue, angle }, i) => {
    const v = adjustments[i] ?? defaultValue;
    return Math.abs(v - defaultValue) <= (angle ? SNAP.angle : SNAP.ratio);
  });
  return allClose && specs.length > 0 ? specs.map((s) => s.defaultValue) : adjustments;
}

/**
 * The drag tooltip: the value of the one adjustment `handle` drags ("25.0%"),
 * or each of its two with what it stands for ("x: 25.0% / y: 50.0%").
 */
export function formatAdjustments(
  kind: ShapeKind,
  handle: Pick<AdjustmentHandle, 'controls'>,
  values: number[],
): string {
  const specs = adjustmentSpecs(kind);
  const axes = { x: 'x', y: 'y', ...slidesEditorMessages().adjustmentAxes };
  const parts = handle.controls.map(({ index, axis }) => {
    const v = values[index] ?? specs[index].defaultValue;
    const value = specs[index].angle ? `${Math.round(v / 60_000)}°` : `${(v / 1_000).toFixed(1)}%`;
    return { label: axes[axis], value };
  });
  if (parts.length === 1) return parts[0].value;
  return parts.map(({ label, value }) => `${label}: ${value}`).join(' / ');
}
