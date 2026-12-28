import type { DocxImageFetcher, Document } from '@wafflebase/docs';
import { HwpxExporter, type HwpxNotice } from '@wafflebase/docs/hwp';
import { reportSkippedImage } from './image-fetcher.js';

export interface CliHwpxExportResult {
  bytes: Uint8Array;
  /** Non-zero counters of what could not be written, in display order. */
  notices: HwpxNotice[];
  /** The same as one English sentence, for stderr. */
  summary: string;
}

/**
 * Render `doc` to a `.hwpx` byte buffer. An image the fetcher cannot deliver
 * is reported on stderr and left out, as in the DOCX export. Node has no
 * canvas to re-encode with, so WebP and other formats Hangul does not open are
 * left out too, and counted in the notices.
 */
export async function exportHwpx(
  doc: Document,
  opts: { imageFetcher?: DocxImageFetcher } = {},
): Promise<CliHwpxExportResult> {
  const { blob, report } = await HwpxExporter.export(
    doc,
    opts.imageFetcher,
    undefined,
    reportSkippedImage,
  );
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    notices: report.notices(),
    summary: report.summary('en'),
  };
}
