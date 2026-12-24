import { containRect, coverCrop } from '../../model/image-fit';
import type { Crop, ImageElement } from '../../model/element';
import {
  colorChangeRgb,
  duotoneRgb,
  LUMA,
  overlaidPictures,
  readBiLevel,
  readColorChange,
  readDuotone,
  readPicture,
  readTile,
  tileOrigin,
  type Picture,
  type PictureTile,
} from '../../model/picture';
import { blurSigma, filterPixels, readPictureFilters } from '../../model/picture-filters';
import { shadeFill } from '../../model/paint';
import type { Fill, PaintedColor, Theme } from '../../model/theme';
import { clearShadow, paintShadowOnly } from './effects-renderer';
import { getOrLoadImage } from './image-cache';
import { resolveFillStyle, type PaintBox } from './render-context';
import type { FrameSize } from './shapes/builder';

/** A loaded picture, or a recolored copy of one. */
type Bitmap = HTMLImageElement | HTMLCanvasElement;

const bitmapSize = (b: Bitmap): FrameSize =>
  'naturalWidth' in b ? { w: b.naturalWidth, h: b.naturalHeight } : { w: b.width, h: b.height };

/** `drawElement` subscribes to the pictures of the fills it paints. */
const SUBSCRIBED = (): void => {};

/**
 * Fill `path`, or the whole `box` without one, with a color, gradient, pattern
 * or picture. A picture spans the box. Its base color stands in while it loads
 * and when it cannot be loaded.
 *
 * `overhang`: the path leaves the box (a callout's tail). The picture goes on
 * out there by repeating, as in the server's preview.
 *
 * `shade` lightens (> 0) or darkens the paint, for the faces of a 3D look.
 */
export function paintFill(
  ctx: CanvasRenderingContext2D,
  fill: Fill | string,
  theme: Theme,
  box: PaintBox & { overhang?: boolean },
  path?: Path2D,
  rule: CanvasFillRule = 'nonzero',
  shade = 0,
): void {
  const { x = 0, y = 0, w, h, outline } = box;
  const picture = readPicture(fill);
  const img = picture && getOrLoadImage(picture.src, SUBSCRIBED);
  if (!picture || !img) {
    ctx.fillStyle = resolveFillStyle(ctx, shadeFill(fill, shade, theme), theme, w, h, x, y, outline);
    if (path) ctx.fill(path, rule);
    else ctx.fillRect(x, y, w, h);
    return;
  }
  const paint = (target: CanvasRenderingContext2D): void => {
    target.save();
    if (path) target.clip(path, rule);
    target.translate(x, y);
    if (box.overhang && !picture.tile) {
      for (const [i, j] of AROUND) {
        target.save();
        target.translate(i * w, j * h);
        drawPicture(target, img, { w, h }, picture, theme);
        target.restore();
      }
    }
    drawPicture(target, img, { w, h }, picture, theme, box.overhang ? 1 : 0);
    if (shade) {
      target.globalAlpha *= Math.abs(shade) * (picture.opacity ?? 1);
      target.fillStyle = shade > 0 ? '#ffffff' : '#000000';
      target.fillRect(0, 0, w, h);
    }
    target.restore();
  };
  ctx.save();
  // The clip would cut the shadow of the picture away.
  const hasShadow = ctx.shadowBlur || ctx.shadowOffsetX || ctx.shadowOffsetY;
  if (path && hasShadow && paintShadowOnly(ctx, { w, h }, paint, box.overhang ? Math.max(w, h) : 0)) clearShadow(ctx);
  paint(ctx);
  ctx.restore();
}

/** The boxes surrounding a box, in units of its size. */
const AROUND = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => [i, j])).filter(([i, j]) => i || j);

/**
 * Paint a loaded picture into the `w × h` box at the origin. Tiles go on
 * `reach` boxes beyond it.
 */
export function drawPicture(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  { w, h }: FrameSize,
  data: Omit<Picture, 'src'> & Pick<ImageElement['data'], 'fit'>,
  theme?: Theme,
  reach = 0,
  /** Pixels of the bitmap per deck px, where the box is not in those. */
  density?: Density,
): void {
  // `opacity < 1` comes from PPTX `<a:alphaModFix>`. Multiplying
  // into the existing `globalAlpha` (instead of replacing it) keeps
  // outer ghost/selection passes composing correctly.
  const opacity = data.opacity;
  const useAlpha = typeof opacity === 'number' && opacity < 1;
  // Recolor + brightness/contrast compose into a single `ctx.filter`.
  const filter = imageFilter(data);
  const useFilter = filter !== 'none';
  if (useAlpha || useFilter) {
    ctx.save();
    if (useAlpha) ctx.globalAlpha = ctx.globalAlpha * opacity;
    if (useFilter) ctx.filter = filter;
  }
  const bitmap = (theme && recoloredBitmap(img, data, theme, density ?? densityOf(img, data, { w, h }))) ?? img;
  const tile = readTile(data.tile);
  const style = tile && tileStyle(ctx, bitmap, tile, data.crop, { w, h });
  if (style) {
    ctx.save();
    ctx.fillStyle = style;
    ctx.fillRect(0 - reach * w, 0 - reach * h, (1 + 2 * reach) * w, (1 + 2 * reach) * h);
    ctx.restore();
  } else if (data.crop) {
    // `crop` takes precedence over `fit` (documented on `ImageFit`):
    // an explicit crop rect is drawn stretched to the frame exactly as
    // before, so cropping behavior is unchanged when both are set.
    drawPart(ctx, bitmap, data.crop, w, h);
  } else {
    drawFitted(ctx, bitmap, bitmapSize(img), w, h, data.fit);
  }
  if (useAlpha || useFilter) ctx.restore();
}

function drawPart(ctx: CanvasRenderingContext2D, img: Bitmap, crop: Crop, w: number, h: number): void {
  const { w: nw, h: nh } = bitmapSize(img);
  ctx.drawImage(img, crop.x * nw, crop.y * nh, crop.w * nw, crop.h * nh, 0, 0, w, h);
}

/**
 * Paint a loaded bitmap into the `w × h` frame honoring its `fit` mode
 * (see {@link ImageFit}). Only reached on the non-cropped path.
 *
 * - `'fill'` / absent — stretch to the frame (historical behavior), one
 *   4-arg `drawImage(img, 0, 0, w, h)`.
 * - `'contain'` — scale by `min(w/nw, h/nh, 1)` (the `1` clamp is the
 *   no-upscale rule) and center. A bitmap smaller than the frame is drawn
 *   at natural size rather than upscaled/pixelated.
 * - `'cover'` — crop a frame-aspect-ratio rect from the center of the
 *   bitmap (source rect) and stretch it to the frame, so the frame is
 *   always filled. No-upscale does not apply: covering requires filling.
 *
 * Falls back to `'fill'` if natural dimensions are unavailable (0), which
 * would otherwise divide by zero.
 */
function drawFitted(
  ctx: CanvasRenderingContext2D,
  img: Bitmap,
  { w: nw, h: nh }: FrameSize,
  w: number,
  h: number,
  fit: ImageElement['data']['fit'],
): void {
  if (fit === 'contain') {
    const r = containRect(nw, nh, w, h);
    if (r) {
      ctx.drawImage(img, r.x, r.y, r.w, r.h);
      return;
    }
  } else if (fit === 'cover') {
    const c = coverCrop(nw, nh, w, h);
    if (c) {
      drawPart(ctx, img, c, w, h);
      return;
    }
  }
  ctx.drawImage(img, 0, 0, w, h);
}

/**
 * Build the CSS `ctx.filter` string for an image's recolor + brightness
 * + contrast adjustments, or `'none'` when no adjustment applies.
 * Brightness / contrast are stored as `[-1, 1]` deltas; CSS expects a
 * multiplier where `1` is unchanged, so each maps to `1 + clamp(v)`.
 */
export function imageFilter(data: Omit<Picture, 'src'>): string {
  const parts: string[] = [];
  if (data.recolor === 'grayscale') parts.push('grayscale(1)');
  else if (data.recolor === 'sepia') parts.push('sepia(1)');
  const clamp = (v: number): number => Math.max(-1, Math.min(1, v));
  if (typeof data.brightness === 'number' && data.brightness !== 0) {
    parts.push(`brightness(${(1 + clamp(data.brightness)).toFixed(3)})`);
  }
  if (typeof data.contrast === 'number' && data.contrast !== 0) {
    parts.push(`contrast(${(1 + clamp(data.contrast)).toFixed(3)})`);
  }
  return parts.length > 0 ? parts.join(' ') : 'none';
}

/** Largest side of a derived bitmap; a mirrored tile holds four copies. */
const MAX_SIDE = 4096;
const MAX_RECOLORED_SIDE = 2048;
/** Derived bitmaps kept per picture, so that zooming does not pile them up. */
const MAX_DERIVED = 8;
/** Recolored copies and tiles of a picture. They go when it does. */
const derived = new WeakMap<Bitmap, Map<string, HTMLCanvasElement>>();

function derive(
  img: Bitmap,
  key: string,
  size: FrameSize,
  paint: (ctx: CanvasRenderingContext2D) => void,
): HTMLCanvasElement | undefined {
  let made = derived.get(img);
  if (!made) derived.set(img, (made = new Map()));
  const known = made.get(key);
  if (known) return known;
  if (typeof document === 'undefined') return undefined;
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.imageSmoothingQuality = 'high';
  paint(ctx);
  if (made.size >= MAX_DERIVED) made.clear();
  made.set(key, canvas);
  return canvas;
}

type Density = { x: number; y: number };

/** Standard deviation, in pixels, below which a blur is not worth more of them. */
const FINEST_BLUR = 4;

/** Pixels of the whole bitmap per deck px, in steps: a box being resized would remake it for every frame. */
function densityOf(img: Bitmap, { crop, tile, fit }: Pick<ImageElement['data'], 'crop' | 'fit'> & { tile?: unknown }, box: FrameSize): Density {
  const { w, h } = bitmapSize(img);
  const step = (v: number) => (v > 0 && Number.isFinite(v) ? 2 ** (Math.round(Math.log2(v) * 8) / 8) : 1);
  const at = readTile(tile) ?? box;
  const [x, y] = [((crop?.w ?? 1) * w) / at.w, ((crop?.h ?? 1) * h) / at.h];
  const even = crop || tile ? undefined : fit === 'contain' ? Math.max(x, y, 1) : fit === 'cover' ? Math.min(x, y) : undefined;
  return { x: step(even ?? x), y: step(even ?? y) };
}

/** The pixels of `color` painted over a bitmap; `undefined` where a picture in it cannot be read. */
function paintedPixels(color: PaintedColor, { w, h }: FrameSize, { x, y }: Density, theme: Theme): Uint8ClampedArray | undefined {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [w, h];
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.scale(x, y);
  paintFill(ctx, color, theme, { w: w / x, h: h / y });
  try {
    return ctx.getImageData(0, 0, w, h).data;
  } catch {
    return undefined;
  }
}

/**
 * `img` with one color changed, its luminance mapped onto two and its filters
 * applied, as `data` says; `undefined` when it says none of these. Also where the pixels cannot be read
 * (no canvas, or a host that does not allow it), which leaves the picture in
 * its own colors.
 */
function recoloredBitmap(
  img: HTMLImageElement,
  { recolor, colorChange, filters: listed }: Pick<Picture, 'recolor' | 'colorChange' | 'filters'>,
  theme: Theme,
  density: Density,
): HTMLCanvasElement | undefined {
  const [duotone, biLevel, stored] = [readDuotone(recolor), readBiLevel(recolor), readColorChange(colorChange)];
  const filters = readPictureFilters(listed);
  if (!duotone && !biLevel && !stored && !filters) return undefined;
  const ends = duotone && duotoneRgb(duotone, theme);
  const cut = biLevel && biLevel.threshold * 255;
  const change = stored && colorChangeRgb(stored, theme);
  const { w, h } = bitmapSize(img);
  // What follows depends on how large the picture is shown, and is made again for every size.
  const pictures = overlaidPictures(filters);
  const scaled = filters?.some((f) => f.kind === 'blur' || f.kind === 'alphaMod' || ('color' in f && f.color && 'paint' in f.color));
  // Nothing as sharp as a full-size bitmap is left of a blurred one.
  const blur = Math.max(0, ...(filters ?? []).map((f) => (f.kind === 'blur' ? blurSigma(f.radius) * Math.min(density.x, density.y) : 0)));
  // Shrinking blends colors, and the one to change must be met exactly.
  const shrink = Math.min(1, (change ? MAX_SIDE : MAX_RECOLORED_SIDE) / Math.max(w, h), change || !blur ? 1 : FINEST_BLUR / blur);
  const size = { w: Math.max(1, Math.round(w * shrink)), h: Math.max(1, Math.round(h * shrink)) };
  try {
    return derive(img, `recolor|${JSON.stringify([change, ends, cut, ...(filters ? [filters, theme.colors] : []),
      ...(scaled ? [density, pictures.map(({ src }) => !!getOrLoadImage(src, SUBSCRIBED))] : [])])}`, size, (ctx) => {
      ctx.drawImage(img, 0, 0, size.w, size.h);
      const image = ctx.getImageData(0, 0, size.w, size.h);
      const px = image.data;
      for (let i = 0; i < px.length; i += 4) {
        if (change && px[i] === change.from[0] && px[i + 1] === change.from[1] && px[i + 2] === change.from[2]) {
          for (let c = 0; c < 3; c++) px[i + c] = change.to[c];
          px[i + 3] *= change.alpha;
        }
        if (!ends && cut === undefined) continue;
        const luma = px[i] * LUMA[0] + px[i + 1] * LUMA[1] + px[i + 2] * LUMA[2];
        for (let c = 0; c < 3; c++) {
          if (ends) px[i + c] = ends.dark[c] + ((ends.light[c] - ends.dark[c]) * luma) / 255;
          // Rounded, since the weights leave white a hair under 255.
          else px[i + c] = Math.round(luma) >= cut! ? 255 : 0;
        }
      }
      if (filters) {
        const shown = { x: density.x * shrink, y: density.y * shrink };
        const paint = (color: PaintedColor) => paintedPixels(color, size, shown, theme);
        filterPixels(px, filters, theme, { ...size, density: shown, paint });
      }
      ctx.putImageData(image, 0, 0);
    });
  } catch {
    return undefined;
  }
}

/**
 * A canvas pattern that repeats `img` as `tile` says over `box`.
 * A tile shown smaller than its bitmap is shrunk first, since sampling the full
 * one would turn a fine texture into noise.
 */
function tileStyle(
  ctx: CanvasRenderingContext2D,
  img: Bitmap,
  tile: PictureTile,
  crop: Crop = { x: 0, y: 0, w: 1, h: 1 },
  box: PaintBox,
): CanvasPattern | undefined {
  const { w: nw, h: nh } = bitmapSize(img);
  const flipX = tile.flip === 'x' || tile.flip === 'xy';
  const flipY = tile.flip === 'y' || tile.flip === 'xy';
  const m = ctx.getTransform?.();
  // Halve while that leaves at least the device px the tile covers.
  const side = (part: number, shown: number, copies: number): number => {
    let px = Math.max(1, part);
    while (px > MAX_SIDE / copies || (px > 1 && px / 2 >= shown)) px /= 2;
    return Math.max(1, Math.round(px));
  };
  const cw = side(crop.w * nw, m ? tile.w * Math.hypot(m.a, m.b) : Infinity, flipX ? 2 : 1);
  const ch = side(crop.h * nh, m ? tile.h * Math.hypot(m.c, m.d) : Infinity, flipY ? 2 : 1);
  const [nx, ny] = [flipX ? 2 : 1, flipY ? 2 : 1];
  const key = ['tile', crop.x, crop.y, crop.w, crop.h, tile.flip, cw, ch].join('|');
  const bitmap = derive(img, key, { w: cw * nx, h: ch * ny }, (c) => {
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        c.setTransform(i ? -1 : 1, 0, 0, j ? -1 : 1, i * 2 * cw, j * 2 * ch);
        drawPart(c, img, crop, cw, ch);
      }
    }
  });
  const pattern = bitmap && ctx.createPattern(bitmap, 'repeat');
  if (!pattern) return undefined;
  const { x, y } = tileOrigin(tile, box.w, box.h);
  pattern.setTransform({ a: tile.w / cw, b: 0, c: 0, d: tile.h / ch, e: x + (box.x ?? 0), f: y + (box.y ?? 0) });
  return pattern;
}

/**
 * The picture a color carries as a style to fill text with, stretched over
 * `box` or tiled in it. `undefined` when there is none, or not yet.
 */
export function pictureStyle(
  ctx: CanvasRenderingContext2D,
  color: unknown,
  theme: Theme,
  box: PaintBox,
): CanvasPattern | undefined {
  const picture = readPicture(color);
  const img = picture && getOrLoadImage(picture.src, SUBSCRIBED);
  if (!img || !(box.w > 0 && box.h > 0)) return undefined;
  const { tile, crop, src: _, kind: __, ...look } = picture;
  // A pattern has neither opacity nor filter, so those go into its bitmap.
  let bitmap: Bitmap | undefined = img;
  if (Object.keys(look).length > 0) {
    const { w, h } = bitmapSize(img);
    const shrink = Math.min(1, MAX_RECOLORED_SIDE / Math.max(w, h));
    const size = { w: Math.max(1, Math.round(w * shrink)), h: Math.max(1, Math.round(h * shrink)) };
    const density = densityOf(img, { crop, tile }, box);
    const loaded = overlaidPictures(look.filters).map(({ src }) => !!getOrLoadImage(src, SUBSCRIBED));
    const key = `look|${JSON.stringify([look, theme.colors, ...(look.filters ? [density, loaded] : [])])}`;
    bitmap = derive(img, key, size, (c) => drawPicture(c, img, size, look, theme, 0, density));
  }
  return bitmap && tileStyle(ctx, bitmap, tile ?? { x: 0, y: 0, w: box.w, h: box.h }, crop, box);
}
