import { imageNaturalSize } from '@wafflebase/core/image-size';
import type { Crop, Frame, ImageElement } from '../../model/element';
import { generateId } from '../../model/element';
import { imageDpi } from '../../model/image-dpi';
import { readTile, type Picture, type PictureTile } from '../../model/picture';
import type { BackgroundImage } from '../../model/presentation';
import type { ColorScheme, PaintedColor } from '../../model/theme';
import type { ClrMap } from './color';
import type { EmuScale } from './geometry';
import { EMU_PER_INCH, parseXfrm } from './geometry';
import { parseImageClip } from './image-clip';
import { overlayFills, parseImageAdjustments, readAltText } from './effects';
import type { PptxArchive } from './unzip';
import type { PptxRel } from './rels';
import { resolveRelsTarget } from './rels';
import { ImportReport } from './report';
import type { UploadImage, UploadMedia } from './index';
import { parseSlideMedia } from './slide-media';
import { extensionOf, uploadPicture, uploadSvgRaster, type RasterizeSvg } from './media';
import { attr, attrInt, child, descendant, NS } from './xml';

/**
 * Where `tagTextPictures` leaves the media part a blip names, for blips that
 * are read outside the part they come from.
 */
export const PART_ATTR = 'wafflebasePart';

export interface ImageParseContext {
  archive: PptxArchive;
  /** The slide part path, used to resolve relative rels targets. */
  slidePartPath: string;
  rels: Map<string, PptxRel>;
  uploadImage?: UploadImage;
  /** Absent ⇒ a video or a sound keeps only its poster. */
  uploadMedia?: UploadMedia;
  /** Rasterizer for `<asvg:svgBlip>`; absent => the PNG fallback is used. */
  rasterizeSvg?: RasterizeSvg;
  /** Slide px per px of the picture's own frame (its groups' scale). */
  worldScale?: { x: number; y: number };
  scale: EmuScale;
  report: ImportReport;
  /**
   * Master `<p:clrMap>` for resolving the `<a:schemeClr>`s of shadows and
   * duotones. Optional; the context of a part that is not a slide lacks it.
   */
  clrMap?: ClrMap;
  /** Reads the fill that lies over a picture or behind it. Without it the former is counted. */
  readFill?: (host: Element, images: ImageParseContext) => Promise<PaintedColor | undefined>;
  /** Deck palette, to average the paint of a slide background. */
  themeColors?: ColorScheme;
}

/**
 * Resolve `<a:blipFill>` → uploaded src + how the picture is shown.
 * Returns `undefined` and bumps `report.skippedImages` when the blip
 * is missing, the rel doesn't resolve, or no `uploadImage` callback
 * is configured. Soft-fails on upload errors (logs and counts skip)
 * so a single broken image cannot tank the whole import.
 */
export async function parseBlipFill(
  blipFill: Element | undefined,
  ctx: ImageParseContext,
  /** Frame the picture is drawn in; sizes the raster of an SVG blip. */
  frame?: { w: number; h: number },
): Promise<Picture | undefined> {
  const blip = blipFill ? child(blipFill, 'blip') : undefined;
  // Prefer `<a:srcRect>` (source crop); fall back to `<a:stretch><a:fillRect>`
  // (destination cover crop). PowerPoint expresses "Fill" cropping either way.
  const crop = blipFill
    ? parseSrcRect(child(blipFill, 'srcRect')) ?? parseStretchFillRect(blipFill)
    : undefined;

  const tile = blip && blipFill && (await parseTile(blipFill, blip, crop, ctx));
  // A tile is as large as its bitmap, so an SVG's own size would not do.
  const src = blip ? await resolveBlipSrc(blip, ctx, tile ? undefined : frame, crop) : undefined;
  if (!src) {
    ctx.report.skippedImages += 1;
    return undefined;
  }

  const opacity = blip ? parseAlphaModFix(child(blip, 'alphaModFix')) : undefined;
  // Recolor / brightness / contrast live on `<a:blip>` itself, so both
  // `<p:pic>` and shape-`blipFill` images inherit them through here.
  const fills = new Map<Element, PaintedColor>();
  for (const host of blip && ctx.readFill ? overlayFills(blip) : []) {
    const fill = await ctx.readFill!(host, ctx);
    if (fill) fills.set(host, fill);
  }
  const adjustments = parseImageAdjustments(blip, ctx.clrMap, ctx.report, { scale: ctx.scale, fills });
  return {
    src,
    ...(crop ? { crop } : {}),
    ...(tile ? { tile } : {}),
    ...(opacity !== undefined ? { opacity } : {}),
    ...(adjustments ?? {}),
  };
}

/**
 * URL of a blip's picture. `<a:blip r:embed>` names a bitmap that newer
 * exporters pair with `<asvg:svgBlip>`, the picture they really mean; Canva's
 * bitmap can be a 9 px stand-in for a 150 px frame.
 */
async function resolveBlipSrc(
  blip: Element,
  ctx: ImageParseContext,
  frame: { w: number; h: number } | undefined,
  crop: Crop | undefined,
): Promise<string | undefined> {
  const upload = ctx.uploadImage;
  if (!upload) return undefined;
  let path = embedPath(blip, ctx);
  let svgPath = embedPath(descendant(blip, 'svgBlip'), ctx);
  if (path && extensionOf(path) === 'svg') {
    svgPath ??= path;
    path = undefined;
  }
  const drawn = frame && drawnSize(frame, crop, ctx);
  if (svgPath && drawn) {
    const raster = await uploadSvgRaster(
      ctx.archive, svgPath, path, drawn, upload, ctx.rasterizeSvg, ctx.report,
    );
    if (raster) return raster;
  }
  return path ? pictureSrc(path, ctx, frame, crop) : undefined;
}

/** Slide px the whole picture covers when `crop` of it spans `frame`. */
function drawnSize(
  frame: { w: number; h: number },
  crop: Crop | undefined,
  ctx: ImageParseContext,
): { width: number; height: number } {
  const { x, y } = ctx.worldScale ?? { x: 1, y: 1 };
  return { width: (frame.w * x) / (crop?.w || 1), height: (frame.h * y) / (crop?.h || 1) };
}

/** URL of the picture part at `path`, or `undefined` when it cannot be shown. */
export async function pictureSrc(
  path: string,
  ctx: ImageParseContext,
  frame?: { w: number; h: number },
  crop?: Crop,
): Promise<string | undefined> {
  if (!ctx.uploadImage) return undefined;
  try {
    const drawn = frame && drawnSize(frame, crop, ctx);
    return await uploadPicture(ctx.archive, path, drawn, ctx.uploadImage, ctx.rasterizeSvg, ctx.report);
  } catch (err) {
    console.warn(`pptx import: image upload failed for ${path}:`, err);
    return undefined;
  }
}

/**
 * `<a:tile sx sy tx ty flip algn>`. At 100% a tile is the picture (what
 * `srcRect` leaves of it) at its physical size, from the density `<a:blipFill
 * dpi>` or the file states. Without a readable size the picture is stretched
 * and the report says so.
 */
async function parseTile(
  blipFill: Element,
  blip: Element,
  crop: Crop | undefined,
  ctx: ImageParseContext,
): Promise<PictureTile | undefined> {
  const el = child(blipFill, 'tile');
  if (!el) return undefined;
  const path = embedPath(blip, ctx);
  const bytes = path ? await ctx.archive.readBytes(path) : undefined;
  const size = bytes && imageNaturalSize(bytes);
  const [sx, sy] = ['sx', 'sy'].map((n) => Math.abs(attrInt(el, n) ?? 100_000) / 100_000);
  if (!bytes || !size || !sx || !sy) {
    ctx.report.picturesApproximated += 1;
    return undefined;
  }
  const own = attrInt(blipFill, 'dpi');
  const dpi = own ? { x: own, y: own } : imageDpi(bytes);
  const flip = attr(el, 'flip');
  const algn = attr(el, 'algn');
  // `readTile` drops a `flip` or `algn` that is not one of the schema's.
  return readTile({
    w: (size.w * (crop?.w ?? 1) * sx * EMU_PER_INCH * ctx.scale.sx) / dpi.x,
    h: (size.h * (crop?.h ?? 1) * sy * EMU_PER_INCH * ctx.scale.sy) / dpi.y,
    x: (attrInt(el, 'tx') ?? 0) * ctx.scale.sx,
    y: (attrInt(el, 'ty') ?? 0) * ctx.scale.sy,
    flip,
    align: algn === 'tl' ? undefined : algn,
  });
}

/** Archive path behind an element's `r:embed`. */
export function embedPath(el: Element | undefined, ctx: ImageParseContext): string | undefined {
  const tagged = el?.getAttribute(PART_ATTR);
  if (tagged != null) return tagged || undefined;
  const rid = el ? el.getAttributeNS(NS.R, 'embed') || el.getAttribute('r:embed') : null;
  const rel = rid ? ctx.rels.get(rid) : undefined;
  return rel ? resolveRelsTarget(ctx.slidePartPath, rel.target) : undefined;
}

/**
 * What a slide / master background keeps of a picture. Brightness and
 * contrast are not in the `BackgroundImage` model and are left out.
 */
export function toBackgroundImage({ brightness: _b, contrast: _c, ...image }: Picture): BackgroundImage {
  return image;
}

/**
 * Parse `<p:pic>` into an `ImageElement`. Returns `undefined` and bumps
 * `report.skippedImages` when the blip is missing, the rel doesn't
 * resolve, or no `uploadImage` callback is configured. `inheritedFrame` is
 * the resolved frame of a picture placeholder.
 */
export async function parsePic(
  pic: Element,
  ctx: ImageParseContext,
  inheritedFrame?: Frame,
): Promise<ImageElement | undefined> {
  const spPr = child(pic, 'spPr');
  const xfrm = spPr ? child(spPr, 'xfrm') : undefined;
  const frame = inheritedFrame ?? parseXfrm(xfrm, ctx.scale);

  const blipFill = child(pic, 'blipFill');
  const blip = await parseBlipFill(blipFill, ctx, frame);
  if (!blip) return undefined;

  // Alt text is on the `<p:nvPicPr><p:cNvPr descr>`, not on the blip itself.
  const alt = readAltText(pic);
  const clip = parseImageClip(spPr);
  const fill = spPr && (await ctx.readFill?.(spPr, ctx));
  const media = await parseSlideMedia(pic, ctx);

  return {
    id: generateId(),
    type: 'image',
    frame,
    data: {
      ...blip,
      ...(clip ? { clip } : {}),
      ...(fill ? { fill } : {}),
      ...(alt ? { alt } : {}),
      ...(media ? { media } : {}),
    },
  };
}

/**
 * `<a:alphaModFix amt="19000"/>` — `amt` is in thousandths of a
 * percent (100_000 = fully opaque). Returns `undefined` when missing
 * or when the value rounds to a no-op (>= 1) so default-opacity
 * images don't carry a redundant field.
 */
function parseAlphaModFix(alphaModFix: Element | undefined): number | undefined {
  if (!alphaModFix) return undefined;
  const amt = attrInt(alphaModFix, 'amt');
  if (typeof amt !== 'number') return undefined;
  const opacity = Math.max(0, Math.min(1, amt / 100_000));
  return opacity < 1 ? opacity : undefined;
}

/**
 * `<a:srcRect l="10000" t="0" r="0" b="0"/>` — each axis is in
 * thousandths of the image dimension. Our `Crop` is normalized to a
 * 0..1 sub-rectangle (origin + size).
 */
function parseSrcRect(srcRect: Element | undefined): Crop | undefined {
  if (!srcRect) return undefined;
  const l = (attrInt(srcRect, 'l') ?? 0) / 100_000;
  const t = (attrInt(srcRect, 't') ?? 0) / 100_000;
  const r = (attrInt(srcRect, 'r') ?? 0) / 100_000;
  const b = (attrInt(srcRect, 'b') ?? 0) / 100_000;
  if (l === 0 && t === 0 && r === 0 && b === 0) return undefined;
  return {
    x: l,
    y: t,
    w: Math.max(0, 1 - l - r),
    h: Math.max(0, 1 - t - b),
  };
}

/**
 * `<a:stretch><a:fillRect l t r b/></a:stretch>` — insets (thousandths of a
 * percent) of the destination rectangle the image is stretched into, relative
 * to the shape bounds. NEGATIVE insets scale the image *past* the shape
 * (PowerPoint "Fill" / cover crop) and the shape clips it; this is the
 * destination-side dual of `<a:srcRect>`. We convert it to the equivalent
 * source `Crop` so the renderer's source-rect path reproduces the cover
 * region instead of stretching the whole image into a mismatched frame.
 *
 * The fill region maps image fraction `u` to shape fraction `x` via
 * `x = l + u·(1-l-r)`, so the shape window `x∈[0,1]` corresponds to source
 * `u∈[-l/fw, (1-l)/fw]` (with `fw = 1-l-r`). Positive insets put the image
 * inside the shape; the crop then reaches outside `[0,1]` and the uncovered
 * band stays transparent. The default all-zero fillRect is a no-op.
 */
function parseStretchFillRect(blipFill: Element): Crop | undefined {
  const stretch = child(blipFill, 'stretch');
  const fillRect = stretch ? child(stretch, 'fillRect') : undefined;
  if (!fillRect) return undefined;
  const l = (attrInt(fillRect, 'l') ?? 0) / 100_000;
  const t = (attrInt(fillRect, 't') ?? 0) / 100_000;
  const r = (attrInt(fillRect, 'r') ?? 0) / 100_000;
  const b = (attrInt(fillRect, 'b') ?? 0) / 100_000;
  // Default fillRect (no-op): image fills the shape exactly, no crop needed.
  if (l === 0 && t === 0 && r === 0 && b === 0) return undefined;
  const fw = 1 - l - r;
  const fh = 1 - t - b;
  if (fw <= 0 || fh <= 0) return undefined;
  return { x: -l / fw, y: -t / fh, w: 1 / fw, h: 1 / fh };
}

