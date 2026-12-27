// Image placeholder colors are intentionally hard-coded; they represent a
// system fallback UI (broken/loading image) and don't follow the deck theme.
import type { ImageClip, ImageElement } from '../../model/element';
import type { Theme } from '../../model/theme';
import { readCrop } from '../../model/picture';
import { getOrLoadImage, isImageFailed } from './image-cache';
import { frameLine } from '../../model/stroke-compound';
import { drawPicture, paintFill } from './picture-renderer';
import { slidesCanvasMessages } from './messages';
import { shapeOutline, type FrameSize } from './shape-renderer';
import { strokeShapePath } from './stroke-renderer';
import { PATH_BUILDERS } from './shapes';
import { buildFreeformPath } from './shapes/freeform';

export { imageFilter } from './picture-renderer';

/**
 * Draw an image element into element-local coordinates (top-left at
 * 0,0). Returns `true` if SOMETHING was painted (a real bitmap or a
 * load-failed placeholder), `false` only while the image is still
 * loading. Callers schedule a re-render once `onLoad` fires.
 *
 * The caller still owns the frame transform; this routine only knows
 * about (w, h). Without a `theme` a duotone and the
 * fill behind the picture are left out.
 */
export function drawImage(
  ctx: CanvasRenderingContext2D,
  { w, h }: FrameSize,
  data: ImageElement['data'],
  onLoad: () => void,
  theme?: Theme,
  live?: LiveFrame,
): boolean {
  // Without area there is no place for the picture, nor for a notice about it.
  if (!(w > 0 && h > 0)) return true;
  const img = live ?? getOrLoadImage(data.src, onLoad);
  const outline = img && data.clip ? clipOutline({ w, h }, data.clip) : undefined;
  if (outline) {
    ctx.save();
    ctx.clip(outline.path, outline.rule);
    try {
      return drawImage(ctx, { w, h }, { ...data, clip: undefined }, onLoad, theme, live);
    } finally {
      ctx.restore();
    }
  }
  if (img && data.fill && theme) paintFill(ctx, data.fill, theme, { w, h });
  if (live) {
    drawFrame(ctx, live, { w, h }, data);
    return true;
  }
  if (img) {
    drawPicture(ctx, img as HTMLImageElement, { w, h }, data, theme);
    return true;
  }
  // Image failed to load — paint a placeholder so the user can see the
  // alt text instead of a blank rectangle. Spec: "Image load failure —
  // render a placeholder box with the alt text" (docs/design/slides/slides.md).
  if (isImageFailed(data.src)) {
    drawImageFailurePlaceholder(ctx, w, h, data.alt);
    return true;
  }
  return false;
}

/** What a playing video or sound shows in place of its poster. */
export type LivePicture = LiveFrame | 'hidden';
/** A video, or a frame of one that is no longer loaded. */
type LiveFrame = HTMLVideoElement | HTMLCanvasElement;

/** The current frame of a video, cropped and faded as its poster is. */
function drawFrame(
  ctx: CanvasRenderingContext2D,
  video: LiveFrame,
  { w, h }: FrameSize,
  data: ImageElement['data'],
): void {
  const { x, y, w: cw, h: ch } = readCrop(data.crop) ?? { x: 0, y: 0, w: 1, h: 1 };
  if (cw <= 0 || ch <= 0) return;
  ctx.save();
  if (typeof data.opacity === 'number') ctx.globalAlpha *= Math.max(0, Math.min(1, data.opacity));
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  ctx.drawImage(video, (-x * w) / cw, (-y * h) / ch, w / cw, h / ch);
  ctx.restore();
}

/**
 * Draw an image element with its outline, which follows `clip` when there is
 * one and the frame otherwise, centered on it or around it (`Stroke.align`).
 * Like PowerPoint, the outline keeps its own opacity when the picture is faded.
 * Same return value as {@link drawImage}.
 */
export function drawImageElement(
  ctx: CanvasRenderingContext2D,
  size: FrameSize,
  data: ImageElement['data'],
  theme: Theme,
  onLoad: () => void,
  live?: LiveFrame,
): boolean {
  const painted = drawImage(ctx, size, data, onLoad, theme, live);
  if (painted && data.stroke && data.stroke.width > 0 && size.w > 0 && size.h > 0) {
    const clip = data.clip && clipOutline(size, data.clip);
    if (clip) {
      const outline = shapeOutline(data.clip!, clip.path);
      strokeShapePath(ctx, data.stroke, clip.path, theme, { ...size, outline }, { rule: clip.rule });
    } else {
      const { stroke, x, y, w, h } = frameLine(data.stroke, size);
      const path = new Path2D();
      path.rect(x, y, w, h);
      strokeShapePath(ctx, stroke, path, theme, size);
    }
  }
  return painted;
}

/** The outline of an image clip, or `undefined` for one we cannot draw. */
function clipOutline(
  size: FrameSize,
  clip: ImageClip,
): { path: Path2D; rule: CanvasFillRule } | undefined {
  if (clip.kind === 'freeform') {
    return clip.path && { path: buildFreeformPath(size, clip.path), rule: clip.path.rule === 'evenodd' ? 'evenodd' : 'nonzero' };
  }
  const path = PATH_BUILDERS.get(clip.kind)?.(size, clip.adjustments);
  return path && { path, rule: 'nonzero' };
}

/**
 * Crop-session preview. `full`/`window` are in the element's CENTRED-
 * LOCAL space (origin at the frame centre, rotation removed); the
 * preview applies `center` + `rotation` so a rotated image crops in its
 * own rotated frame. The `full` rect is the whole bitmap at the current
 * display scale; the `window` rect is the bright crop window over it.
 * The region of `full` outside `window` is dimmed so the user sees what
 * is being trimmed away (Google-Slides crop mode).
 */
export interface CropPreview {
  /** Element being cropped — masked from the normal element pass. */
  elementId: string;
  src: string;
  /** Fixed world rotation centre of the session. */
  center: { x: number; y: number };
  /** Frame rotation in radians (0 for axis-aligned images). */
  rotation: number;
  full: { x: number; y: number; w: number; h: number };
  window: { x: number; y: number; w: number; h: number };
  /** Opacity of the dimmed (trimmed-away) region. Default 0.4. */
  dimAlpha?: number;
}

/**
 * Paint a crop-session preview: the full bitmap dimmed, then the crop
 * window re-painted at full opacity through a clip. No-op while the
 * image is still loading (caller re-renders on load).
 */
export function drawCropPreview(
  ctx: CanvasRenderingContext2D,
  preview: CropPreview,
  onLoad: () => void,
): void {
  const img = getOrLoadImage(preview.src, onLoad);
  if (!img) return;
  const { full, window, center, rotation } = preview;
  ctx.save();
  // Move into the element's rotated, centre-origin local frame so the
  // centred-local full/window rects paint in the right place.
  ctx.translate(center.x, center.y);
  if (rotation !== 0) ctx.rotate(rotation);
  // 1. Dimmed full bitmap — the trimmed-away region shows through here.
  ctx.save();
  ctx.globalAlpha = ctx.globalAlpha * (preview.dimAlpha ?? 0.4);
  ctx.drawImage(img, full.x, full.y, full.w, full.h);
  ctx.restore();
  // 2. Bright window — clip to the crop window, repaint the full bitmap.
  ctx.save();
  ctx.beginPath();
  ctx.rect(window.x, window.y, window.w, window.h);
  ctx.clip();
  ctx.drawImage(img, full.x, full.y, full.w, full.h);
  ctx.restore();
  ctx.restore();
}

function drawImageFailurePlaceholder(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  alt: string | undefined,
): void {
  ctx.save();
  // Light fill + dashed border so the placeholder is visually distinct
  // from a real shape but still gives a sense of the image's frame.
  ctx.fillStyle = '#f3f4f6';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#9ca3af';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  ctx.setLineDash([]);
  // Centred text, two lines max: a "broken image" hint and the alt
  // text (if any). Keep the font intentionally simple — we don't want
  // CJK fallback complications to leak into the placeholder path.
  ctx.fillStyle = '#6b7280';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '14px system-ui, sans-serif';
  const cx = w / 2;
  const cy = h / 2;
  const unavailable = slidesCanvasMessages().imageUnavailable;
  if (alt) {
    ctx.fillText(unavailable, cx, cy - 10);
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(alt, cx, cy + 10);
  } else {
    ctx.fillText(unavailable, cx, cy);
  }
  ctx.restore();
}
