import type { BlockMarker } from '@wafflebase/docs';
import type { PaintedColor } from '../../model/theme';
import { embedPath, parseBlipFill, PART_ATTR, type ImageParseContext } from './image';
import { EXT_TO_MIME, extensionOf, uploadPicture } from './media';
import { toPictureColor } from './shape';
import { child, descendant, NS } from './xml';

/**
 * Write the media part each `<a:blip>` below `root` names onto the element,
 * for list bullets and the fill of runs. Its `r:embed` only means something in the part it came from, and by the
 * time a paragraph is parsed the slide's, the layout's and the master's
 * properties are merged into one element.
 */
export function tagTextPictures(root: Element, ctx: ImageParseContext): void {
  const all = root.getElementsByTagNameNS(NS.A, 'blip');
  for (let i = 0; i < all.length; i++) {
    for (const el of [all[i], descendant(all[i], 'svgBlip')]) {
      el?.setAttribute(PART_ATTR, embedPath(el, ctx) ?? '');
    }
  }
}

/** List markers and runs waiting for their picture, with the element that names it. */
export type PendingPictures = Array<
  | { marker: BlockMarker; buBlip: Element }
  | { place: (color: PaintedColor) => void; blipFill: Element }
>;

/** What a metafile bullet is drawn for, in slide px: the em of a large title. */
const BULLET_SIZE = { width: 128, height: 128 };

/** Upload the pictures of `pending`; one that cannot be had is counted. */
export async function placeTextPictures(
  pending: PendingPictures,
  ctx: ImageParseContext,
): Promise<void> {
  for (const item of pending) {
    if ('place' in item) {
      const picture = await parseBlipFill(item.blipFill, ctx);
      if (picture) item.place(toPictureColor(picture));
      continue;
    }
    const { marker, buBlip } = item;
    const part = embedPath(child(buBlip, 'blip'), ctx) ?? '';
    let src: string | undefined;
    if (ctx.uploadImage && extensionOf(part) in EXT_TO_MIME) {
      try {
        src = await uploadPicture(
          ctx.archive, part, BULLET_SIZE, ctx.uploadImage, ctx.rasterizeSvg, ctx.report,
        );
      } catch (err) {
        console.warn(`pptx import: image upload failed for ${part}:`, err);
      }
    }
    if (src) marker.image = { src };
    else ctx.report.skippedImages += 1;
  }
}
