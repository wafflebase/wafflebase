import type { Frame, ImageClip, ImageElement } from '../../model/element.js';
import type { SlideMedia } from '../../model/media.js';
import { containRect, coverCrop } from '../../model/image-fit.js';
import { readCrop, readTile } from '../../model/picture.js';
import { areaFillXml, blipFillBody, pictureFillXml, type MediaSize, type PictureResolver } from './picture.js';
import { freeformToCustGeom } from './freeform.js';
import { kindToPrst, lineXml, xfrmXml } from './shape.js';
import { effectsToXml } from './effects.js';
import { avLstXml, attr, escapeXmlAttr } from './xml.js';
import { presetAdjustmentNames } from '../../view/canvas/shapes/preset.js';

/** Where the picture itself is: `'contain'` leaves a margin in the frame. */
export function pictureFrame({ frame, data }: ImageElement, natural?: MediaSize | null): Frame {
  if (!natural || data.fit !== 'contain' || readTile(data.tile) || readCrop(data.crop)) return frame;
  const r = containRect(natural.w, natural.h, frame.w, frame.h);
  return r ? { ...frame, x: frame.x + r.x, y: frame.y + r.y, w: r.w, h: r.h } : frame;
}

/**
 * Serialize an {@link ImageElement} to a `<p:pic>` element.
 *
 * The orchestrator (Task 12) is responsible for resolving the image bytes,
 * adding the media file + relationship to the zip, and passing the resulting
 * `embedRId` here.
 *
 * **Crop convention** (verified against `src/import/pptx/image.ts`
 * `parseSrcRect`):
 *   - OOXML `<a:srcRect l t r b>` values are in thousandths-of-a-percent,
 *     i.e. `100_000` = 100 % of the image dimension.
 *   - `l` = `crop.x * 100_000`, `t` = `crop.y * 100_000`,
 *     `r` = `(1 - crop.x - crop.w) * 100_000`,
 *     `b` = `(1 - crop.y - crop.h) * 100_000`.
 *   This is the exact inverse of the importer's `l / 100_000` → `crop.x` etc.
 *
 * **Opacity** (`<a:alphaModFix>`): stored as `[0, 1]`, emitted as `100_000`ths.
 *   Omitted when `opacity === undefined || opacity >= 1`.
 *
 * **Recolor** (verified against `parseImageAdjustments`):
 *   - `'grayscale'` → `<a:grayscl/>` (direct inverse of `child(blip,'grayscl')`).
 *   - `'sepia'` → `<a:duotone>` with the two `SEPIA_TONES`, which the importer
 *     reads back as `'sepia'`.
 *   - a `Duotone` → `<a:duotone>` with its own two colors.
 *   - a `BiLevel` → `<a:biLevel>`.
 * `colorChange` → `<a:clrChange>`.
 *
 * **Brightness / contrast** (`<a:lum>`): stored as `[-1, 1]`, emitted as
 *   `Math.round(v * 100_000)`. Exact inverse of `bright / 100_000` in importer.
 *
 * **Fit** (`data.fit`): OOXML has no `object-fit`, so a fitted image is
 * baked into what it renders as, given the bitmap's `natural` pixel size:
 *   - `'cover'` → the centred crop as `<a:srcRect>` (same numbers the canvas
 *     renderer uses, via `coverCrop`);
 *   - `'contain'` → the frame shrunk to the letterboxed rect (`containRect`),
 *     kept centred so a rotation pivots on the same point.
 * An explicit `crop` wins, as it does on canvas. Without a `natural` size
 * (unreadable header, SVG) the image exports stretched, as before. Re-import
 * therefore yields a crop or a smaller frame rather than `fit` — the same
 * picture, a different representation.
 */
export function imageToXml(
  el: ImageElement,
  embedRId: string,
  natural?: MediaSize | null,
  mediaRIds?: MediaRIds | null,
  resolvePicture?: PictureResolver,
): string {
  const { data } = el;
  const frame = pictureFrame(el, natural);
  let crop = readCrop(data.crop);
  // A `<p:pic>` is always stretched, so a tiled picture is a shape's fill.
  const tiled = !!natural && !!readTile(data.tile);
  if (tiled) {
    // `fit` does not apply to tiles.
  } else if (!crop && natural && data.fit === 'cover') {
    crop = coverCrop(natural.w, natural.h, frame.w, frame.h) ?? undefined;
  }

  // Non-visual props
  const descrAttr = attr('descr', data.alt);
  const cNvPr = `<p:cNvPr id="0" name="${escapeXmlAttr(el.id)}"${descrAttr}/>`;
  const nv =
    `<p:nvPicPr>` +
    cNvPr +
    `<p:cNvPicPr/>` +
    mediaXml(data.media, mediaRIds) +
    `</p:nvPicPr>`;

  // Shape properties: transform + clip geometry + fill + outline + effects.
  // A tiled picture takes the place of the fill behind it.
  const spPr =
    `<p:spPr>` +
    xfrmXml(frame) +
    clipGeomXml(data.clip, frame) +
    (tiled ? pictureFillXml(data, { rId: embedRId, size: natural! }, resolvePicture) : data.fill ? areaFillXml(data.fill, resolvePicture) : '') +
    lineXml(data.stroke) +
    effectsToXml(data.effects) +
    `</p:spPr>`;

  if (tiled) {
    return `<p:sp><p:nvSpPr>${cNvPr}<p:cNvSpPr/><p:nvPr/></p:nvSpPr>${spPr}</p:sp>`;
  }

  return (
    `<p:pic>` +
    nv +
    `<p:blipFill>${blipFillBody({ ...data, crop }, embedRId, undefined, resolvePicture)}</p:blipFill>` +
    spPr +
    `</p:pic>`
  );
}

/** The relationships PowerPoint finds a medium by: since 2010, and before. */
export interface MediaRIds {
  media: SlideMedia;
  embed: string;
  link: string;
}

/** `<p:nvPr>` with the medium: the inverse of `parseSlideMedia` in the importer. */
function mediaXml(stored: unknown, rIds: MediaRIds | null | undefined): string {
  if (!stored || !rIds) return '<p:nvPr/>';
  const { media, embed, link } = rIds;
  const times = (tag: string, a: string, x: number | undefined, b: string, y: number | undefined): string =>
    x || y ? `<p14:${tag}${attr(a, x)}${attr(b, y)}/>` : '';
  return (
    `<p:nvPr><a:${media.kind}File r:link="${link}"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}">` +
    `<p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="${embed}">` +
    times('trim', 'st', media.trimStartMs, 'end', media.trimEndMs) +
    times('fade', 'in', media.fadeInMs, 'out', media.fadeOutMs) +
    `</p14:media></p:ext></p:extLst></p:nvPr>`
  );
}

/** Picture outline: the inverse of `parseImageClip` in the importer. */
function clipGeomXml(clip: ImageClip | undefined, frame: Frame): string {
  if (clip?.kind === 'freeform') {
    if (clip.path) return freeformToCustGeom(clip.path, frame);
    clip = undefined;
  }
  const kind = clip?.kind ?? 'rect';
  const avLst = avLstXml(clip?.adjustments, presetAdjustmentNames(kind));
  return `<a:prstGeom prst="${escapeXmlAttr(kindToPrst(kind))}">${avLst}</a:prstGeom>`;
}
