import type { Crop, Frame } from '../../model/element';
import type { MasterBackground } from '../../model/master';
import { clone } from '../../model/clone';
import {
  DEFAULT_BACKGROUND,
  isInheritableFill,
  SLIDE_HEIGHT,
  SLIDE_WIDTH,
  type Background,
} from '../../model/presentation';
import type { ColorScheme, Fill } from '../../model/theme';
import { parseColorFromContainer, type ClrMap } from './color';
import { parsePatternFill } from './paint-blend';
import type { ImportReport } from './report';
import { parseGradientFill, toPaintedColor, toPictureColor } from './shape';
import { parseBlipFill, toBackgroundImage, type ImageParseContext } from './image';
import { styledFill, type FillStyles } from './style-matrix';
import { child } from './xml';

/**
 * The model reads a bare `background` role as "inherit". Where a part names
 * that color to cover a different master background or a picture on it, spell it with a no-op
 * modifier so it stays an override.
 */
export function pinBackground(
  bg: Background,
  master: MasterBackground | undefined,
): Background {
  if (bg.image || !bg.fill || bg.fill.kind !== 'role' || !isInheritableFill(bg.fill)) return bg;
  if (!master || (!master.image && isInheritableFill(master.fill))) return bg;
  return { fill: { ...bg.fill, lumMod: 1 } };
}

/**
 * Parse a `<p:bg>` element (from a slide, layout or master) into a
 * {@link Background}. `<p:bgPr>` holds a `blipFill` (image), `gradFill`,
 * `pattFill` or `solidFill`; `<p:bgRef>` points at such a fill in the theme
 * (`fillStyles`) and gives it its color, which stands alone when the theme has
 * no usable entry. `undefined` when nothing usable is found.
 */
export async function readBackground(
  bgEl: Element,
  clrMap: ClrMap,
  imageCtx: ImageParseContext,
  fillStyles?: FillStyles,
): Promise<Background | undefined> {
  const bgRef = child(bgEl, 'bgRef');
  if (bgRef) {
    const styled = styledFill(bgRef, fillStyles);
    const fill = styled && fillStyles && (await readFill(styled, clrMap, fillStyles.imageCtx));
    if (fill) return fill;
    const color = parseColorFromContainer(bgRef, clrMap);
    return color && { fill: color };
  }
  const bgPr = child(bgEl, 'bgPr');
  return bgPr && readFill(bgPr, clrMap, imageCtx);
}

/**
 * The fill of `<p:sp useBgFill="1">`, a shape that shows the slide background
 * where it lies. PowerPoint Designer covers its slides with one, over a
 * `<a:fillRef>` that is not meant to be seen. `frame` is in slide px.
 */
export function backgroundFill(
  { fill = DEFAULT_BACKGROUND.fill!, image }: Background,
  frame: Frame,
  slide: { w: number; h: number },
  ctx: { report: ImportReport; themeColors?: ColorScheme },
): Fill {
  const whole = [frame.x, frame.y, frame.w - slide.w, frame.h - slide.h].every(
    (d) => Math.abs(d) <= slide.w / 100,
  );
  if (!image) {
    // Gradients and patterns are laid over the shape, not over the slide.
    if (!whole && (fill.kind === 'gradient' || fill.paint)) ctx.report.paintsApproximated += 1;
    return fill;
  }
  const { tile, crop = { x: 0, y: 0, w: 1, h: 1 }, ...picture } = image;
  if (tile) {
    const shifted = { ...tile, x: tile.x - frame.x, y: tile.y - frame.y };
    return toPictureColor({ ...image, ...(!tile.align && { tile: shifted }) }, fill);
  }
  const part: Crop = {
    x: crop.x + (frame.x / slide.w) * crop.w,
    y: crop.y + (frame.y / slide.h) * crop.h,
    w: (frame.w / slide.w) * crop.w,
    h: (frame.h / slide.h) * crop.h,
  };
  return toPictureColor(whole ? image : { ...picture, crop: part }, fill);
}

/** The background the fill child of `host` describes. */
async function readFill(
  host: Element,
  clrMap: ClrMap,
  imageCtx: ImageParseContext,
): Promise<Background | undefined> {
  // blipFill (image background) — populate `image` alongside the
  // theme-role fill so transparent regions of the image still show
  // a sensible color underneath, and so an upload failure doesn't
  // leave us with a missing background entirely.
  const blipFill = child(host, 'blipFill');
  if (blipFill) {
    const blip = await parseBlipFill(blipFill, { ...imageCtx, clrMap }, { w: SLIDE_WIDTH, h: SLIDE_HEIGHT });
    if (blip) {
      return { fill: clone(DEFAULT_BACKGROUND).fill, image: toBackgroundImage(blip) };
    }
    // Upload failed / blip unresolved — fall through so the slide
    // still gets the theme background instead of nothing.
  }
  const grad = child(host, 'gradFill');
  if (grad) {
    const g = parseGradientFill(grad, clrMap);
    if (g) return { fill: g.type === 'linear' ? g : toPaintedColor(g, imageCtx) };
  }
  const patt = child(host, 'pattFill');
  if (patt) {
    const color = parsePatternFill(patt, clrMap, imageCtx.themeColors);
    if (!color.paint) imageCtx.report.paintsApproximated += 1;
    return { fill: color };
  }
  const solid = child(host, 'solidFill');
  if (solid) {
    const color = parseColorFromContainer(solid, clrMap);
    if (color) return { fill: color };
  }
  return undefined;
}
