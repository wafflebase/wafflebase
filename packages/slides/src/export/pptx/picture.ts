import type { Crop } from '../../model/element.js';
import { SEPIA_TONES } from '../../model/image-tones.js';
import { readBiLevel, readColorChange, readCrop, readDuotone, readPicture, readTile, type Picture, type PictureTile } from '../../model/picture.js';
import type { Fill } from '../../model/theme.js';
import { colorChildXml, fillXml } from './color.js';
import { pxToEmuX, pxToEmuY } from './units.js';

/** Natural size of a bitmap, and the density its file states. */
export interface MediaSize {
  w: number;
  h: number;
  /** Absent ⇒ 96. */
  dpi?: { x: number; y: number };
}

/**
 * The relationship of a picture's media in the part being written, or `null`
 * when its bytes could not be fetched. `size` is `null` when unreadable.
 */
export type PictureResolver = (src: string) => { rId: string; size: MediaSize | null } | null;

/** The fill of a shape, text box or table cell: {@link fillXml}, or a picture. */
export function areaFillXml(fill: Fill | string, resolve: PictureResolver | undefined): string {
  const picture = readPicture(fill);
  const media = picture && resolve?.(picture.src);
  return picture && media ? pictureFillXml(picture, media) : fillXml(fill);
}

/** `<a:blipFill>` for a shape, a cell or a background. */
export function pictureFillXml(picture: Picture, media: NonNullable<ReturnType<PictureResolver>>): string {
  return `<a:blipFill dpi="0" rotWithShape="1">${blipFillBody(picture, media.rId, media.size)}</a:blipFill>`;
}

/**
 * What a `CT_BlipFillProperties` holds: the inverse of the importer's
 * `parseBlipFill`. Without a readable `size` a tiled picture is stretched.
 */
export function blipFillBody(picture: Picture, rId: string, size?: MediaSize | null): string {
  const tile = size && readTile(picture.tile);
  const crop = readCrop(picture.crop);
  return (
    `<a:blip r:embed="${rId}">${blipEffects(picture)}</a:blip>` +
    (crop ? srcRectXml(crop) : '') +
    (tile ? tileXml(tile, crop, size) : '<a:stretch><a:fillRect/></a:stretch>')
  );
}

function blipEffects({ opacity, recolor, colorChange, brightness, contrast }: Picture): string {
  let xml = '';
  if (opacity !== undefined && opacity < 1) {
    xml += `<a:alphaModFix amt="${Math.round(Math.max(0, Number(opacity)) * 100_000)}"/>`;
  }
  const change = readColorChange(colorChange);
  if (change) {
    xml +=
      `<a:clrChange><a:clrFrom>${colorChildXml(change.from)}</a:clrFrom>` +
      `<a:clrTo>${colorChildXml(change.to)}</a:clrTo></a:clrChange>`;
  }
  const duotone = readDuotone(recolor);
  const biLevel = readBiLevel(recolor);
  if (recolor === 'grayscale') xml += '<a:grayscl/>';
  else if (recolor === 'sepia') {
    xml += `<a:duotone>${SEPIA_TONES.map((value) => colorChildXml({ kind: 'srgb', value })).join('')}</a:duotone>`;
  } else if (biLevel) {
    xml += `<a:biLevel thresh="${Math.round(biLevel.threshold * 100_000)}"/>`;
  } else if (duotone) {
    xml += `<a:duotone>${colorChildXml(duotone.dark)}${colorChildXml(duotone.light)}</a:duotone>`;
  }
  if (brightness !== undefined || contrast !== undefined) {
    const lum = (name: string, v: number | undefined): string =>
      v !== undefined ? ` ${name}="${Math.round(v * 100_000)}"` : '';
    xml += `<a:lum${lum('bright', brightness)}${lum('contrast', contrast)}/>`;
  }
  return xml;
}

/** `sx` / `sy` relate the tile to the physical size of what `crop` leaves. */
function tileXml(tile: PictureTile, crop: Crop | undefined, size: MediaSize): string {
  const scale = (emu: number, px: number, part: number, dpi: number): number =>
    Math.min(0x7fffffff, Math.round((emu / ((px * part * 914_400) / dpi)) * 100_000));
  const sx = scale(pxToEmuX(tile.w), size.w, crop?.w ?? 1, size.dpi?.x ?? 96);
  const sy = scale(pxToEmuY(tile.h), size.h, crop?.h ?? 1, size.dpi?.y ?? 96);
  return (
    `<a:tile tx="${pxToEmuX(tile.x)}" ty="${pxToEmuY(tile.y)}" sx="${sx}" sy="${sy}"` +
    ` flip="${tile.flip ?? 'none'}" algn="${tile.align ?? 'tl'}"/>`
  );
}

/**
 * Inverse of `parseSrcRect` in `src/import/pptx/image.ts`.
 *
 * OOXML `<a:srcRect l t r b>` insets are in thousandths-of-a-percent
 * (`100_000` = 100 % of the image dimension on that axis). Given our
 * model Crop `{ x, y, w, h }` (all in `[0, 1]`):
 *   - `l = crop.x`  → left edge offset
 *   - `t = crop.y`  → top edge offset
 *   - `r = 1 − crop.x − crop.w` → right edge distance from image right
 *   - `b = 1 − crop.y − crop.h` → bottom edge distance from image bottom
 */
export function srcRectXml(crop: Crop): string {
  const l = Math.round(crop.x * 100_000);
  const t = Math.round(crop.y * 100_000);
  const r = Math.round((1 - crop.x - crop.w) * 100_000);
  const b = Math.round((1 - crop.y - crop.h) * 100_000);
  return `<a:srcRect l="${l}" t="${t}" r="${r}" b="${b}"/>`;
}
