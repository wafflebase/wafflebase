import type { Crop, Effects, Frame, ImageElement, ImageRecolor } from '../../model/element';
import { generateId } from '../../model/element';
import type { ColorScheme } from '../../model/theme';
import type { ClrMap } from './color';
import type { EmuScale } from './geometry';
import { parseXfrm } from './geometry';
import { parseImageClip } from './image-clip';
import { parseEffects, parseImageAdjustments, readAltText } from './effects';
import type { PptxArchive } from './unzip';
import type { PptxRel } from './rels';
import { resolveRelsTarget } from './rels';
import { ImportReport } from './report';
import type { UploadImage } from './index';
import { extensionOf, uploadPart, uploadSvgRaster, type RasterizeSvg } from './media';
import { attrInt, child, descendant, NS } from './xml';

export interface ImageParseContext {
  archive: PptxArchive;
  /** The slide part path, used to resolve relative rels targets. */
  slidePartPath: string;
  rels: Map<string, PptxRel>;
  uploadImage?: UploadImage;
  /** Rasterizer for `<asvg:svgBlip>`; absent => the PNG fallback is used. */
  rasterizeSvg?: RasterizeSvg;
  /** Slide px per px of the picture's own frame (its groups' scale). */
  worldScale?: { x: number; y: number };
  scale: EmuScale;
  report: ImportReport;
  /**
   * Master `<p:clrMap>` for resolving `<a:schemeClr>` shadow colors on
   * `<p:pic>` effects. Optional — background blip parsing (slide /
   * master) builds this context without it and never reads effects.
   */
  clrMap?: ClrMap;
  /** Deck palette, to average the paint of a slide background. */
  themeColors?: ColorScheme;
}

/**
 * Resolved `<a:blipFill>` data, shared by `<p:pic>` (foreground image)
 * and `<p:bgPr>` (slide / master background) parsing.
 */
export type ParsedBlip = {
  src: string;
  opacity?: number;
  crop?: Crop;
  recolor?: ImageRecolor;
  brightness?: number;
  contrast?: number;
};

/**
 * Resolve `<a:blipFill>` → uploaded src + optional opacity/crop.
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
): Promise<ParsedBlip | undefined> {
  const blip = blipFill ? child(blipFill, 'blip') : undefined;
  // Prefer `<a:srcRect>` (source crop); fall back to `<a:stretch><a:fillRect>`
  // (destination cover crop). PowerPoint expresses "Fill" cropping either way.
  const crop = blipFill
    ? parseSrcRect(child(blipFill, 'srcRect')) ?? parseStretchFillRect(blipFill)
    : undefined;

  const src = blip ? await resolveBlipSrc(blip, ctx, frame, crop) : undefined;
  if (!src) {
    ctx.report.skippedImages += 1;
    return undefined;
  }

  const opacity = blip ? parseAlphaModFix(child(blip, 'alphaModFix')) : undefined;
  // Recolor / brightness / contrast live on `<a:blip>` itself, so both
  // `<p:pic>` and shape-`blipFill` images inherit them through here.
  const adjustments = parseImageAdjustments(blip);
  return {
    src,
    ...(crop ? { crop } : {}),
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
  if (svgPath && frame) {
    const { x, y } = ctx.worldScale ?? { x: 1, y: 1 };
    // Only `crop` of the picture spans the frame, so the whole is larger.
    const drawn = {
      width: (frame.w * x) / (crop?.w || 1),
      height: (frame.h * y) / (crop?.h || 1),
    };
    const raster = await uploadSvgRaster(
      ctx.archive, svgPath, path, drawn, upload, ctx.rasterizeSvg, ctx.report,
    );
    if (raster) return raster;
  }
  if (!path) return undefined;
  try {
    return await uploadPart(ctx.archive, path, upload);
  } catch (err) {
    console.warn(`pptx import: image upload failed for ${path}:`, err);
    return undefined;
  }
}

/** Archive path behind an element's `r:embed`. */
function embedPath(el: Element | undefined, ctx: ImageParseContext): string | undefined {
  const rid = el ? el.getAttributeNS(NS.R, 'embed') || el.getAttribute('r:embed') : null;
  const rel = rid ? ctx.rels.get(rid) : undefined;
  return rel ? resolveRelsTarget(ctx.slidePartPath, rel.target) : undefined;
}

/**
 * Project a {@link ParsedBlip} down to the fields a slide / master
 * background image carries (`src` / `opacity` / `crop`). Backgrounds
 * deliberately drop the foreground-only recolor / brightness / contrast
 * adjustments: they aren't in the `BackgroundImage` model, and the shared
 * `drawImage` renderer would otherwise filter the whole-slide background.
 */
export function toBackgroundImage(
  blip: ParsedBlip,
): { src: string; opacity?: number; crop?: Crop } {
  return {
    src: blip.src,
    ...(blip.opacity !== undefined ? { opacity: blip.opacity } : {}),
    ...(blip.crop ? { crop: blip.crop } : {}),
  };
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

  // Drop shadow / reflection live on the host `<p:spPr>`, alt text on the
  // `<p:nvPicPr><p:cNvPr descr>` — not on the blip itself.
  const effects: Effects | undefined = parseEffects(spPr, ctx.scale, ctx.clrMap);
  const alt = readAltText(pic);
  const clip = parseImageClip(spPr);

  return {
    id: generateId(),
    type: 'image',
    frame,
    data: {
      ...blip,
      ...(clip ? { clip } : {}),
      ...(effects ? { effects } : {}),
      ...(alt ? { alt } : {}),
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

