import type { MasterBackground } from '../../model/master';
import { clone } from '../../model/clone';
import {
  DEFAULT_BACKGROUND,
  isInheritableFill,
  type Background,
} from '../../model/presentation';
import { parseColorFromContainer, type ClrMap } from './color';
import { parseGradientFill } from './shape';
import { parseBlipFill, toBackgroundImage, type ImageParseContext } from './image';
import { child } from './xml';

/**
 * The model reads a bare `background` role as "inherit". Where a part names
 * that color to cover a different master background, spell it with a no-op
 * modifier so it stays an override.
 */
export function pinBackground(
  bg: Background,
  master: MasterBackground | undefined,
): Background {
  if (bg.image || !bg.fill || bg.fill.kind !== 'role' || !isInheritableFill(bg.fill)) return bg;
  if (!master || isInheritableFill(master.fill)) return bg;
  return { fill: { ...bg.fill, lumMod: 1 } };
}

/**
 * Parse a `<p:bg>` element (from a slide, layout or master) into a
 * {@link Background}. `<p:bgPr>` holds a `blipFill` (image), `gradFill` or
 * `solidFill`; `<p:bgRef>` points at a theme fill tinted with its own color,
 * which is used as a solid. `undefined` when nothing usable is found.
 */
export async function readBackground(
  bgEl: Element,
  clrMap: ClrMap,
  imageCtx: ImageParseContext,
): Promise<Background | undefined> {
  const bgRef = child(bgEl, 'bgRef');
  if (bgRef) {
    const color = parseColorFromContainer(bgRef, clrMap);
    return color && { fill: color };
  }
  const bgPr = child(bgEl, 'bgPr');
  if (bgPr) {
    // blipFill (image background) — populate `image` alongside the
    // theme-role fill so transparent regions of the image still show
    // a sensible color underneath, and so an upload failure doesn't
    // leave us with a missing background entirely.
    const blipFill = child(bgPr, 'blipFill');
    if (blipFill) {
      const blip = await parseBlipFill(blipFill, imageCtx);
      if (blip) {
        return { fill: clone(DEFAULT_BACKGROUND).fill, image: toBackgroundImage(blip) };
      }
      // Upload failed / blip unresolved — fall through so the slide
      // still gets the theme background instead of nothing.
    }
    const grad = child(bgPr, 'gradFill');
    if (grad) {
      const g = parseGradientFill(grad, clrMap);
      if (g) return { fill: g };
    }
    const solid = child(bgPr, 'solidFill');
    if (solid) {
      const color = parseColorFromContainer(solid, clrMap);
      if (color) return { fill: color };
    }
  }
  return undefined;
}
