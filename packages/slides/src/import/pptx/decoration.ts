import type { Element as SlideElement, Frame } from '../../model/element';
import type { Fill } from '../../model/theme';
import type { ClrMap } from './color';
import type { ImageParseContext } from './image';
import type { Inheritance } from './inherit';
import { uploadSounds } from './sounds';
import { parseSpTree, themeContext } from './shape';
import type { ThemePart } from './theme';
import { child } from './xml';

/** Where a layout's or master's shapes resolve their media, colors and text. */
export interface DecorationContext {
  imageCtx: ImageParseContext;
  clrMap: ClrMap;
  inherit: Inheritance;
  theme?: ThemePart;
  /** See `SlideParseContext.ownExport`. */
  ownExport?: boolean;
  /** What `useBgFill` shapes show; see `backgroundFill`. */
  backgroundFill?: (frame: Frame) => Fill;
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
  await uploadSounds(spTree, ctx.imageCtx);
  return parseSpTree(spTree, {
    archive: ctx.imageCtx.archive,
    slidePartPath: ctx.imageCtx.slidePartPath,
    rels: ctx.imageCtx.rels,
    uploadImage: ctx.imageCtx.uploadImage,
    uploadMedia: ctx.imageCtx.uploadMedia,
    scale: ctx.imageCtx.scale,
    report: ctx.imageCtx.report,
    clrMap: ctx.clrMap,
    inherit: ctx.inherit,
    ...themeContext(ctx.theme),
    rasterizeSvg: ctx.imageCtx.rasterizeSvg,
    backgroundFill: ctx.backgroundFill,
    ownExport: ctx.ownExport,
    skipPlaceholders: true,
  });
}
