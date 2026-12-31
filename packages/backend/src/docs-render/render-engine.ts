import * as docs from '@wafflebase/docs';
import { planFill } from '@wafflebase/docs';
import type {
  Document,
  DocxImageFetcher,
  FillMeasure,
  ImageErrorReporter,
  PdfFonts,
  PdfFontsOptions,
  TextMeasurer,
} from '@wafflebase/docs';

export interface EngineExportOptions {
  sources?: PdfFontsOptions['sources'];
  fetchImpl?: PdfFontsOptions['fetchImpl'];
  imageFetcher?: DocxImageFetcher;
  onImageError?: ImageErrorReporter;
  metadata?: { title?: string };
}

/** The layout and PDF functions of `@wafflebase/docs` a render job calls. */
export interface RenderEngine {
  planFill: typeof planFill;
  prepareMeasurer(doc: Document, fonts: PdfFonts): Promise<TextMeasurer>;
  measureDocument(doc: Document, measurer: TextMeasurer): FillMeasure;
  exportPdf(doc: Document, options: EngineExportOptions): Promise<Uint8Array>;
  missingGlyphs(doc: Document, fonts: PdfFonts): string[] | Promise<string[]>;
}

// Through `unknown` only until the engine branches that add the measurer
// and the PDF export are merged; then `docs` satisfies the interface as it is.
export const docsEngine = docs as unknown as RenderEngine;
