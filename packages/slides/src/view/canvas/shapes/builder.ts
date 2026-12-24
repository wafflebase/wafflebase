// packages/slides/src/view/canvas/shapes/builder.ts

import type { Point } from '../../../model/frame';

export type { Point };
export type FrameSize = { w: number; h: number };

/**
 * Pure path geometry: the filled outline of a shape at a frame size, in
 * element-local coordinates (top-left at 0,0). Missing adjustments take the
 * preset's defaults.
 */
export type PathBuilder = (size: FrameSize, adjustments?: number[]) => Path2D;

/** One adjustable parameter of a shape, in OOXML units. */
export type AdjustmentSpec = {
  /** The preset's own name for it: `adj`, `adj1`, `hf`, … */
  name: string;
  defaultValue: number;
  /** In 60000ths of a degree. Otherwise 100000 is the whole of what it scales. */
  angle: boolean;
};

/**
 * One drag handle for one (or more) adjustment value(s) on a shape.
 * Both functions work in element-local coordinates — origin = frame
 * top-left, axes = pre-rotation. The editor applies the rotation
 * transform once at paint and inverse-transform once at hit-test.
 */
export type AdjustmentHandle = {
  /** The adjustments it drags, and what each stands for in the tooltip. */
  controls: ReadonlyArray<{ index: number; axis: 'x' | 'y' | 'angle' | 'radius' }>;
  /** Where to draw the diamond, in element-local coords. */
  position: (frame: FrameSize, adjustments: number[]) => Point;
  /**
   * Drag pointer (element-local) → new full adjustments array.
   * Indices the handle does not control are passed through from
   * `startAdjustments`.
   */
  apply: (
    frame: FrameSize,
    startAdjustments: number[],
    pointer: Point,
  ) => number[];
};
