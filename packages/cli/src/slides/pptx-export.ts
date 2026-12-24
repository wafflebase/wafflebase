import { exportPptx, mediaFileId, readSlideAnchor, type SlidesDocument } from '@wafflebase/slides/node';
import type { CommentThread } from '../client/http-client.js';
import { reportSkippedImage } from '../docs/image-fetcher.js';

export interface CliPptxExportOptions {
  /**
   * Blob-returning fetcher (the CLI's shared image fetcher). Also downloads
   * the deck's embedded fonts, whose `/fonts/<id>` paths are on the server.
   */
  imageFetcher?: (url: string) => Promise<Blob>;
  /** Where on the server the deck's videos and sounds are, without a slash at the end. */
  mediaBase?: string;
  /** The deck's comment threads, as the comments endpoint returns them. */
  comments?: readonly CommentThread[];
}

export async function exportPptxCli(
  deck: SlidesDocument,
  opts: CliPptxExportOptions = {},
): Promise<Uint8Array> {
  const fetchImage = opts.imageFetcher
    ? async (src: string) => {
        const blob = await opts.imageFetcher!(src);
        return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || 'image/png' };
      }
    : undefined;
  // Same bargain the CLI's docs exports make: behind the SSRF guard a refused
  // or unreachable image is an ordinary outcome, so it is reported and the
  // deck still exports rather than one `src` costing the whole file.
  const fetchFont = opts.imageFetcher
    ? async (src: string) => new Uint8Array(await (await opts.imageFetcher!(src)).arrayBuffer())
    : undefined;
  const { imageFetcher, mediaBase } = opts;
  const fetchMedia = imageFetcher && mediaBase !== undefined
    ? async (src: string) =>
        new Uint8Array(await (await imageFetcher(`${mediaBase}/${mediaFileId(src)}`)).arrayBuffer())
    : undefined;
  return exportPptx(deck, {
    fetchMedia,
    onMediaError: (src, error) =>
      console.warn(`Skipping medium ${src}: ${error instanceof Error ? error.message : String(error)}`),
    comments: opts.comments?.flatMap((t) => {
      const anchor = readSlideAnchor(t.anchor);
      return anchor ? [{ ...t, anchor }] : [];
    }),
    onCommentsDropped: (n) =>
      console.warn(`Skipping ${n} comment thread(s) on deleted slides`),
    onObjectsDropped: (n) =>
      console.warn(`Skipping the file of ${n} embedded object(s) whose picture is rotated, flipped or tiled`),
    fetchImage,
    onImageError: reportSkippedImage,
    fetchFont,
    onFontError: (src, error) =>
      console.warn(`Skipping font ${src}: ${error instanceof Error ? error.message : String(error)}`),
  });
}
