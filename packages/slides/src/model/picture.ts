import type { Block } from '@wafflebase/docs';
import type { Crop, Element, ImageRecolor } from './element';
import { isColor } from './paint';
import { readPictureFilters, rgbOf, type PictureFilter, type Rgb } from './picture-filters';
import { resolveColor, type Theme, type ThemeColor } from './theme';

/**
 * How a picture is shown, whatever holds it: an image element, a background
 * or the `paint` of a fill. No DOM here.
 */

/**
 * A picture recolored onto the line between two colors by its luminance: what
 * is black in it turns `dark`, what is white turns `light` ↔ `<a:duotone>`.
 */
export type Duotone = { kind: 'duotone'; dark: ThemeColor; light: ThemeColor };

/** Black below a luminance of `threshold` (0..1), white from it on ↔ `<a:biLevel>`. */
export type BiLevel = { kind: 'biLevel'; threshold: number };

/**
 * Show one exact color of the bitmap as another, before any recolor ↔
 * `<a:clrChange>`. PowerPoint's "Set Transparent Color" is a `to` without alpha.
 */
export type ColorChange = { from: ThemeColor; to: ThemeColor };

const ALIGN = {
  tl: [0, 0], t: [0.5, 0], tr: [1, 0],
  l: [0, 0.5], ctr: [0.5, 0.5], r: [1, 0.5],
  bl: [0, 1], b: [0.5, 1], br: [1, 1],
} as const;

/** `<a:tile>`: repeat the picture instead of stretching it over the box. */
export type PictureTile = {
  /**
   * Size of one tile in deck px. Absolute, so that it depends neither on the
   * picture having loaded nor on how the host stored its bitmap.
   */
  w: number;
  h: number;
  /** Shift of the first tile from where `align` puts it, in deck px. */
  x: number;
  y: number;
  /** Mirror every second column (`x`), row (`y`) or both. */
  flip?: 'x' | 'y' | 'xy';
  /** Corner, side or center of the box the first tile sits at. Absent ⇒ `tl`. */
  align?: keyof typeof ALIGN;
};

/** The settings of a picture every holder shares. */
export type Picture = {
  src: string;
  /** Part of the bitmap shown; see `ImageElement.data.crop`. */
  crop?: Crop;
  opacity?: number;
  recolor?: ImageRecolor;
  colorChange?: ColorChange;
  /** Read through `readPictureFilters`. */
  filters?: PictureFilter[];
  brightness?: number;
  contrast?: number;
  /** Absent ⇒ stretched over the box. */
  tile?: PictureTile;
};

/** A picture as a fill ↔ `<a:blipFill>`. */
export type PictureFill = { kind: 'picture' } & Picture;

type Stored = Record<string, unknown> | null | undefined;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Past these a stored crop or tile is junk that would overflow an exporter. */
const MAX_CROP = 1000;
const MIN_CROP = 1e-5;
const MAX_TILE = 100_000;

/** A stored crop, checked. `undefined` ⇒ the whole picture. */
export function readCrop(value: unknown): Crop | undefined {
  const c = value as Stored;
  if (!c || ![c.x, c.y, c.w, c.h].every(finite)) return undefined;
  const { x, y, w, h } = c as Crop;
  if (w < MIN_CROP || h < MIN_CROP) return undefined;
  return [x, y, w, h].every((v) => Math.abs(v) <= MAX_CROP) ? { x, y, w, h } : undefined;
}

/** Smaller tiles than this many deck px show nothing but noise. */
const MIN_TILE = 0.1;

/** A stored tile, checked. `undefined` ⇒ stretch the picture. */
export function readTile(value: unknown): PictureTile | undefined {
  const t = value as Stored;
  if (!t || !finite(t.w) || !finite(t.h) || t.w < MIN_TILE || t.h < MIN_TILE) return undefined;
  const bound = (v: number) => Math.max(-MAX_TILE, Math.min(MAX_TILE, v));
  return {
    w: bound(t.w),
    h: bound(t.h),
    x: finite(t.x) ? bound(t.x) : 0,
    y: finite(t.y) ? bound(t.y) : 0,
    ...(t.flip === 'x' || t.flip === 'y' || t.flip === 'xy' ? { flip: t.flip } : {}),
    ...(typeof t.align === 'string' && Object.hasOwn(ALIGN, t.align)
      ? { align: t.align as PictureTile['align'] }
      : {}),
  };
}

/** The duotone a stored `recolor` is, checked; `undefined` for the presets. */
export function readDuotone(value: unknown): Duotone | undefined {
  const d = value as Stored;
  return d && d.kind === 'duotone' && isColor(d.dark) && isColor(d.light)
    ? { kind: 'duotone', dark: d.dark, light: d.light }
    : undefined;
}

/** The black-and-white cut a stored `recolor` is, checked. */
export function readBiLevel(value: unknown): BiLevel | undefined {
  const b = value as Stored;
  return b && b.kind === 'biLevel' && finite(b.threshold)
    ? { kind: 'biLevel', threshold: Math.max(0, Math.min(1, b.threshold)) }
    : undefined;
}

/** A stored color change, checked. */
export function readColorChange(value: unknown): ColorChange | undefined {
  const c = value as Stored;
  return c && isColor(c.from) && isColor(c.to) ? { from: c.from, to: c.to } : undefined;
}

/**
 * The picture a stored color carries, checked like `readPaint`, which leaves
 * pictures out: only a fill can hold one, a line cannot. `undefined` ⇒ paint
 * the color.
 */
export function readPicture(color: unknown): PictureFill | undefined {
  const raw = (color as { paint?: Stored } | null | undefined)?.paint;
  if (raw?.kind !== 'picture' || typeof raw.src !== 'string' || !raw.src) return undefined;
  const { src, opacity, brightness, contrast } = raw;
  const crop = readCrop(raw.crop);
  const recolor =
    raw.recolor === 'grayscale' || raw.recolor === 'sepia' ? raw.recolor : (readDuotone(raw.recolor) ?? readBiLevel(raw.recolor));
  const colorChange = readColorChange(raw.colorChange);
  const filters = readPictureFilters(raw.filters);
  const tile = readTile(raw.tile);
  return {
    kind: 'picture',
    src,
    ...(crop ? { crop } : {}),
    ...(finite(opacity) ? { opacity: Math.max(0, Math.min(1, opacity)) } : {}),
    ...(recolor ? { recolor } : {}),
    ...(colorChange ? { colorChange } : {}),
    ...(filters ? { filters } : {}),
    ...(finite(brightness) ? { brightness } : {}),
    ...(finite(contrast) ? { contrast } : {}),
    ...(tile ? { tile } : {}),
  };
}

/** Top-left of the first tile in a `w × h` box. */
export function tileOrigin(tile: PictureTile, w: number, h: number): { x: number; y: number } {
  const [fx, fy] = ALIGN[tile.align ?? 'tl'];
  return { x: (w - tile.w) * fx + tile.x, y: (h - tile.h) * fy + tile.y };
}

/**
 * Every picture `elements` show, in groups too: image elements, picture fills,
 * those of text among them, and picture bullets. The stored objects, so that an exporter can load or swap each `src`.
 * Whatever has to know a deck's images asks here (backgrounds aside).
 */
export function picturesOf(elements: readonly Element[]): Array<{ src: string }> {
  const out: Array<{ src: string }> = [];
  const addPicture = (picture: { src: string; filters?: unknown }, nested = false) => {
    out.push(picture);
    if (!nested) for (const laid of overlaidPictures(picture.filters)) addPicture(laid, true);
  };
  const add = (fill: unknown) => {
    if (readPicture(fill)) addPicture((fill as { paint: PictureFill }).paint);
  };
  const addText = (body: { blocks?: Block[] } | undefined) => {
    for (const block of body?.blocks ?? []) {
      for (const inline of block?.inlines ?? []) {
        const style = inline?.style;
        add(style?.color);
        add(style?.underlineColor);
        add(style?.textEffects?.outline?.color);
      }
      const image = block?.marker?.image;
      if (typeof image?.src === 'string' && image.src) out.push(image);
    }
  };
  for (const el of elements) {
    if (!el || el.type === 'connector' || !el.data) continue;
    if (el.type === 'image') {
      if (el.data.src) addPicture(el.data);
      add(el.data.fill);
    } else if (el.type === 'group') out.push(...picturesOf(el.data.children ?? []));
    else if (el.type === 'shape' || el.type === 'text') {
      add(el.data.fill);
      addText(el.type === 'text' ? el.data : el.data.text);
    } else if (el.type === 'chart') {
      const { pictures } = el.data;
      for (const p of Array.isArray(pictures) ? pictures : []) if (typeof p?.src === 'string' && p.src) out.push(p);
    } else if (el.type === 'table') {
      for (const row of el.data.rows ?? []) for (const cell of row?.cells ?? []) {
        add(cell?.style?.fill);
        addText(cell?.body);
      }
    }
  }
  return out;
}

/** The pictures laid over one by its stored filters. */
export function overlaidPictures(filters: unknown): PictureFill[] {
  if (!readPictureFilters(filters)) return [];
  return (filters as PictureFilter[]).slice(0, 16).flatMap((f) =>
    f?.kind === 'alphaMod' ? overlaidPictures(Array.isArray(f.by) ? f.by.filter((g) => g?.kind !== 'alphaMod') : undefined)
      : (f?.kind === 'overlay' || f?.kind === 'fill') && readPicture(f.color) ? [f.color.paint as PictureFill] : []);
}

/** Weights of R, G and B in the luminance a duotone maps to its colors. */
export const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** The two ends of a duotone as sRGB bytes. A canvas and an SVG filter share it. */
export function duotoneRgb({ dark, light }: Duotone, theme: Theme): { dark: Rgb; light: Rgb } {
  return { dark: rgbOf(resolveColor(dark, theme)), light: rgbOf(resolveColor(light, theme)) };
}

/** The colors of a change as sRGB bytes, and the opacity (0..1) it leaves. */
export function colorChangeRgb({ from, to }: ColorChange, theme: Theme): { from: Rgb; to: Rgb; alpha: number } {
  return {
    from: rgbOf(resolveColor(from, theme)),
    to: rgbOf(resolveColor(to, theme)),
    alpha: Math.max(0, Math.min(1, to.alpha ?? 1)),
  };
}
