/**
 * The gesture maths of the photo viewers (`image-lightbox-stage.tsx`), free
 * of the DOM. Points are measured from the stage's centre, where an unzoomed
 * picture is centred too.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** A picture's scale over its fitted size, and where its centre has moved. */
export interface PhotoView extends Point {
  scale: number;
}

export const FIT: PhotoView = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 6;
export const DOUBLE_TAP_SCALE = 2.5;

/** A swipe's least travel, and the speed (px/ms) that makes a short one count. */
const SWIPE_PX = 80;
const FLICK_PX = 24;
const FLICK_SPEED = 0.5;

/** The size `object-contain` draws a picture at; the box when unknown. */
export function fittedSize(natural: Size, box: Size): Size {
  if (!(natural.width > 0) || !(natural.height > 0)) return box;
  const k = Math.min(box.width / natural.width, box.height / natural.height);
  return { width: natural.width * k, height: natural.height * k };
}

/** Keeps the picture covering the stage: no pan past its own edge. */
export function clampView(view: PhotoView, fit: Size, stage: Size): PhotoView {
  const limit = (size: number, room: number) =>
    Math.max(0, (size * view.scale - room) / 2);
  const within = (n: number, max: number) =>
    max === 0 ? 0 : Math.min(max, Math.max(-max, n));
  return {
    scale: view.scale,
    x: within(view.x, limit(fit.width, stage.width)),
    y: within(view.y, limit(fit.height, stage.height)),
  };
}

/** Scales by `factor`, holding what is under `at` still. */
export function zoomAbout(view: PhotoView, factor: number, at: Point): PhotoView {
  const scale = Math.min(MAX_SCALE, Math.max(1, view.scale * factor));
  const k = scale / view.scale;
  return { scale, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k };
}

/** A double tap: closer about the finger, or back to the whole picture. */
export function toggleZoom(view: PhotoView, at: Point): PhotoView {
  return view.scale > 1 ? FIT : zoomAbout(FIT, DOUBLE_TAP_SCALE, at);
}

export type Swipe = "previous" | "next" | "close";

/** What a one-finger drag over an unzoomed picture asks for once it lifts. */
export function swipeOf(dx: number, dy: number, ms: number): Swipe | null {
  const across = Math.abs(dx) > Math.abs(dy);
  const far = across ? Math.abs(dx) : dy;
  const flick = far >= FLICK_PX && far / Math.max(1, ms) >= FLICK_SPEED;
  if (far < SWIPE_PX && !flick) return null;
  if (!across) return "close";
  return dx > 0 ? "previous" : "next";
}
