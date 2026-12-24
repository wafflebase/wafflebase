// packages/slides/src/view/canvas/shapes/index.ts
import type { ShapeKind } from '../../../model/element';
import type { AdjustmentHandle, AdjustmentSpec, PathBuilder } from './builder';
import {
  dragPresetHandle,
  presetDefinition,
  presetHandlePosition,
  presetPath,
  PRESET_KINDS,
} from './preset';

/**
 * Shape kind → outline, for every preset. Kinds not listed (`freeform`, and
 * whatever a newer client stored) are handled by the callers.
 */
export const PATH_BUILDERS: ReadonlyMap<ShapeKind, PathBuilder> = new Map(
  PRESET_KINDS.map((kind) => [kind, (size, adjustments) => presetPath(kind, 'fill', size, adjustments)]),
);

/** The adjustments of a kind, in stored order; none for an unknown kind. */
export function adjustmentSpecs(kind: ShapeKind): readonly AdjustmentSpec[] {
  const def = presetDefinition(kind);
  const angles = new Set(
    def?.handles.flatMap((h) => h.refs.filter((r) => r.axis === 'angle').map((r) => r.name)),
  );
  return (def?.adjustments ?? []).map(({ name, value }) => ({
    name,
    defaultValue: value,
    angle: angles.has(name),
  }));
}

const HANDLE_INSET = 8;

/** Keep a diamond inside the frame clear of the resize handles on its edge. */
function clearOfEdge(v: number, side: number): number {
  if (v < 0 || v > side || side < 2 * HANDLE_INSET) return v;
  return Math.min(Math.max(v, HANDLE_INSET), side - HANDLE_INSET);
}

/** The yellow diamonds of a kind (`<a:ahLst>`). */
export function adjustmentHandles(kind: ShapeKind): readonly AdjustmentHandle[] {
  const def = presetDefinition(kind);
  if (!def) return [];
  return def.handles.map((handle) => ({
    controls: handle.refs,
    position: (frame, adjustments) => {
      const { x, y } = presetHandlePosition(def, handle, frame, adjustments);
      return { x: clearOfEdge(x, frame.w), y: clearOfEdge(y, frame.h) };
    },
    apply: (frame, start, pointer) => dragPresetHandle(def, handle, frame, start, pointer),
  }));
}
