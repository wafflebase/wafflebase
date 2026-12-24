import type { Frame, TextInset } from './element';
import { unionRect, type Point, type Rect } from '@wafflebase/core/geometry';

export type { Point };

/**
 * Hit-test a point against a frame, accounting for rotation around the
 * frame's center.
 */
export function containsPoint(frame: Frame, px: number, py: number): boolean {
  const local = toLocal(frame, { x: px, y: py });
  return (
    local.x >= 0 &&
    local.x <= frame.w &&
    local.y >= 0 &&
    local.y <= frame.h
  );
}

/**
 * Convert a point from world (slide) coordinates into the frame's local
 * coordinates, where (0,0) is the top-left corner of the un-rotated
 * frame.
 */
export function toLocal(frame: Frame, p: Point): Point {
  const cx = frame.x + frame.w / 2;
  const cy = frame.y + frame.h / 2;
  const rx = p.x - cx;
  const ry = p.y - cy;
  // Rotate by -rotation to undo the element's rotation.
  const cos = Math.cos(-frame.rotation);
  const sin = Math.sin(-frame.rotation);
  const lx = rx * cos - ry * sin;
  const ly = rx * sin + ry * cos;
  return { x: lx + frame.w / 2, y: ly + frame.h / 2 };
}

/** Bounding box of a (possibly rotated) frame, in world coordinates. */
export function boundingBox(frame: Frame): Rect {
  if (frame.rotation === 0) {
    return { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
  }
  const corners = frameCorners(frame);
  const xs = corners.map((c) => c.x);
  const ys = corners.map((c) => c.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Smallest axis-aligned bbox enclosing multiple frames. */
export function combinedBoundingBox(frames: Frame[]): Rect | undefined {
  return unionRect(frames.map(boundingBox));
}

/**
 * True iff two frames are equal within a sub-pixel tolerance on every
 * component (x, y, w, h, rotation) and have the same flip state. Used by
 * the theme builder cascade to decide whether a slide placeholder still
 * tracks its layout slot (so a layout geometry edit re-flows it) versus
 * having been moved/flipped by the user (so the edit leaves it alone).
 */
export function framesApproxEqual(a: Frame, b: Frame, eps = 0.5): boolean {
  return (
    (a.flipH ?? false) === (b.flipH ?? false) &&
    (a.flipV ?? false) === (b.flipV ?? false) &&
    Math.abs(a.x - b.x) < eps &&
    Math.abs(a.y - b.y) < eps &&
    Math.abs(a.w - b.w) < eps &&
    Math.abs(a.h - b.h) < eps &&
    Math.abs(a.rotation - b.rotation) < 1e-6
  );
}

function frameCorners(frame: Frame): Point[] {
  const cx = frame.x + frame.w / 2;
  const cy = frame.y + frame.h / 2;
  const cos = Math.cos(frame.rotation);
  const sin = Math.sin(frame.rotation);
  const rotate = (lx: number, ly: number): Point => {
    const dx = lx - frame.w / 2;
    const dy = ly - frame.h / 2;
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
  };
  return [
    rotate(0, 0),
    rotate(frame.w, 0),
    rotate(frame.w, frame.h),
    rotate(0, frame.h),
  ];
}

/**
 * `frame` shrunk by per-side insets in its own axes, never below zero size.
 * Uneven insets move the middle, which a turned frame turns about its own.
 */
export function insetFrame(frame: Frame, inset: TextInset): Frame {
  const w = Math.max(0, frame.w - inset.left - inset.right);
  const h = Math.max(0, frame.h - inset.top - inset.bottom);
  const { rotation } = frame;
  if (!rotation) return { x: frame.x + inset.left, y: frame.y + inset.top, w, h, rotation };
  const dx = inset.left + (w - frame.w) / 2;
  const dy = inset.top + (h - frame.h) / 2;
  const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
  return {
    x: frame.x + (frame.w - w) / 2 + dx * cos - dy * sin,
    y: frame.y + (frame.h - h) / 2 + dx * sin + dy * cos,
    w,
    h,
    rotation,
  };
}
