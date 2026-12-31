/** The pictures of a document as parts of the package. */
import type { Block, Document, ImageData } from '../../model/types.js';
import { shownFootnotes } from '../../model/footnotes.js';
import { regionsOf } from '../../model/page-regions.js';
import type { ImageErrorReporter } from '../pdf-image-painter.js';
import type { HwpxExportReport } from './report.js';

export type ImageFetcher = (url: string) => Promise<Blob>;

export interface HwpxImage {
  /** Manifest id, which `hc:img` refers to. */
  id: string;
  href: string;
  mediaType: string;
  bytes: Uint8Array;
}

/** By source; a source without a picture could not be fetched or used. */
export type HwpxImages = Map<string, HwpxImage | 'skipped' | 'unsupported'>;

/** What Hangul opens, by its first bytes: a server's `Content-Type` may be wrong. `image/jpg` is Hangul's spelling. */
const FORMATS: { ext: string; mediaType: string; magic: number[] }[] = [
  { ext: 'png', mediaType: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
  { ext: 'jpg', mediaType: 'image/jpg', magic: [0xff, 0xd8, 0xff] },
  { ext: 'gif', mediaType: 'image/gif', magic: [0x47, 0x49, 0x46, 0x38] },
  { ext: 'bmp', mediaType: 'image/bmp', magic: [0x42, 0x4d] },
];

/** Every picture in `blocks`, in reading order. */
function* imagesIn(blocks: readonly Block[]): Generator<ImageData> {
  for (const block of blocks) {
    for (const { style } of block.inlines) if (style.image) yield style.image;
    for (const row of block.tableData?.rows ?? []) {
      for (const cell of row.cells) if (cell.colSpan !== 0 && cell.rowSpan !== 0) yield* imagesIn(cell.blocks);
    }
  }
}

/**
 * Fetches each source once. Progress is reported only when something will be
 * fetched, and advances past a failure too.
 */
export async function collectImages(
  doc: Document,
  report: HwpxExportReport,
  fetcher?: ImageFetcher,
  onProgress?: (done: number, total: number, phase: string) => void,
  onImageError?: ImageErrorReporter,
): Promise<HwpxImages> {
  // First-page regions are not written, so their pictures are not needed.
  const regions = regionsOf(doc).filter(([key]) => !key.startsWith('first'));
  const blocks = [doc.blocks, ...regions.map(([, region]) => region.blocks), ...shownFootnotes(doc).map((note) => note.blocks)].flat();
  const sources = new Set([...imagesIn(blocks)].map((image) => image.src));
  const images: HwpxImages = new Map();
  if (sources.size > 0 && !fetcher) {
    throw new Error(`HWPX export: the document has ${sources.size} image(s) but no imageFetcher was given`);
  }
  let done = 0;
  onProgress?.(0, sources.size, 'images');
  for (const src of sources) {
    try {
      const bytes = new Uint8Array(await (await fetcher!(src)).arrayBuffer());
      const format = FORMATS.find(({ magic }) => magic.every((byte, i) => bytes[i] === byte));
      if (format) {
        const id = `image${[...images.values()].filter((image) => typeof image === 'object').length + 1}`;
        images.set(src, { id, href: `BinData/${id}.${format.ext}`, mediaType: format.mediaType, bytes });
      } else {
        images.set(src, 'unsupported');
        report.unsupportedImages++;
      }
    } catch (error) {
      if (!onImageError) throw error;
      onImageError(src, error);
      images.set(src, 'skipped');
      report.imagesSkipped++;
    } finally {
      onProgress?.(++done, sources.size, 'images');
    }
  }
  return images;
}
