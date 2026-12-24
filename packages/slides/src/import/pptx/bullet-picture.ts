import type { BlockMarker } from '@wafflebase/docs';
import { embedPath, type ImageParseContext } from './image';
import { EXT_TO_MIME, extensionOf, uploadPicture } from './media';
import { attr, child, NS } from './xml';

/** Where {@link tagBulletPictures} leaves the media part of a `<a:buBlip>`. */
const PART_ATTR = 'wafflebasePart';

/**
 * Write the media part each `<a:buBlip>` below `root` names onto the element.
 * Its `r:embed` only means something in the part it came from, and by the
 * time a paragraph is parsed the slide's, the layout's and the master's
 * properties are merged into one element.
 */
export function tagBulletPictures(root: Element, ctx: ImageParseContext): void {
  const all = root.getElementsByTagNameNS(NS.A, 'buBlip');
  for (let i = 0; i < all.length; i++) {
    all[i].setAttribute(PART_ATTR, embedPath(child(all[i], 'blip'), ctx) ?? '');
  }
}

/** The media part of a tagged `<a:buBlip>`; `''` when it names none. */
export function bulletPicturePart(buBlip: Element): string {
  return attr(buBlip, PART_ATTR) ?? '';
}

/** List markers waiting for their picture, with the media part it is in. */
export type PendingBullets = Array<{ marker: BlockMarker; part: string }>;

/** What a metafile bullet is drawn for, in slide px: the em of a large title. */
const BULLET_SIZE = { width: 128, height: 128 };

/** Upload the pictures of `pending`; one that cannot be had is counted. */
export async function placeBulletPictures(
  pending: PendingBullets,
  ctx: Pick<ImageParseContext, 'archive' | 'uploadImage' | 'rasterizeSvg' | 'report'>,
): Promise<void> {
  for (const { marker, part } of pending) {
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
