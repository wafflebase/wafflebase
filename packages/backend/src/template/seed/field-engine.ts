import * as docs from '@wafflebase/docs';
import type { Document, PdfFonts, TextMeasurer } from '@wafflebase/docs';

/**
 * The PDF functions of `@wafflebase/docs` that `catalog:fields` uses. They are
 * written on a branch of their own, so this states their types until it is
 * merged; then import them directly and delete this file.
 */
export interface PdfEngine {
  measureDocument(
    doc: Document,
    measurer: TextMeasurer,
  ): { pages: number; rowHeights: number[] };
  prepareMeasurer(doc: Document, fonts: PdfFonts): Promise<TextMeasurer>;
  exportPdf(
    doc: Document,
    opts: { imageFetcher: (url: string) => Promise<Blob> },
  ): Promise<Uint8Array>;
}

const NAMES: (keyof PdfEngine)[] = [
  'measureDocument',
  'prepareMeasurer',
  'exportPdf',
];

/** Throws while `@wafflebase/docs` lacks one of the functions. */
export function pdfEngine(): PdfEngine {
  const engine = docs as unknown as Partial<PdfEngine>;
  const missing = NAMES.filter((name) => typeof engine[name] !== 'function');
  if (missing.length > 0) {
    throw new Error(`@wafflebase/docs has no ${missing.join(', ')} yet`);
  }
  return engine as PdfEngine;
}
