import type { Element as SlideElement } from '../../model/element';
import type { ColorScheme, FontScheme } from '../../model/theme';
import type { ClrMap } from './color';
import type { ImageParseContext } from './image';
import type { Inheritance } from './inherit';
import { parseSpTree } from './shape';
import { child } from './xml';

/** Where a layout's or master's shapes resolve their media, colors and text. */
export interface DecorationContext {
  imageCtx: ImageParseContext;
  clrMap: ClrMap;
  inherit: Inheritance;
  themeFonts?: FontScheme;
  themeColors?: ColorScheme;
  lineStyleWidths?: ReadonlyArray<number | undefined>;
}

/**
 * Parse the shapes a layout or master paints behind every slide that uses it:
 * logos, bars, panels. Its placeholders are left out, since they only carry
 * prompt text and formatting for the slide's own.
 */
export async function parseDecoration(
  root: Element,
  ctx: DecorationContext,
): Promise<SlideElement[]> {
  const cSld = child(root, 'cSld');
  const spTree = cSld ? child(cSld, 'spTree') : undefined;
  if (!spTree) return [];
  return parseSpTree(spTree, {
    archive: ctx.imageCtx.archive,
    slidePartPath: ctx.imageCtx.slidePartPath,
    rels: ctx.imageCtx.rels,
    uploadImage: ctx.imageCtx.uploadImage,
    scale: ctx.imageCtx.scale,
    report: ctx.imageCtx.report,
    idMap: new Map(),
    shapeKindByPptxId: new Map(),
    clrMap: ctx.clrMap,
    inherit: ctx.inherit,
    themeFonts: ctx.themeFonts,
    themeColors: ctx.themeColors,
    rasterizeSvg: ctx.imageCtx.rasterizeSvg,
    lineStyleWidths: ctx.lineStyleWidths,
    skipPlaceholders: true,
  });
}
