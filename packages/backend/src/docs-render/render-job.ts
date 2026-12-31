import { PdfFonts } from '@wafflebase/docs';
import type {
  Document,
  FieldList,
  FieldValue,
  FillOptions,
  FillOutcome,
  PdfFontsOptions,
} from '@wafflebase/docs';
import { eachBlock } from './doc-blocks';
import type { DocsPdf, DocsPdfImages } from './docs-render.types';
import { docsEngine, type RenderEngine } from './render-engine';

export type RenderJob =
  | {
      kind: 'fill';
      doc: Document;
      list: FieldList;
      values: Record<string, FieldValue>;
      options: FillOptions;
    }
  | { kind: 'pdf'; doc: Document; title: string; images: DocsPdfImages };

export type RenderResult<J extends RenderJob = RenderJob> = J extends {
  kind: 'fill';
}
  ? FillOutcome
  : DocsPdf;

/** Missing characters named in one problem line. */
const MAX_LISTED_GLYPHS = 20;

/**
 * The renderer's work, apart from the thread it runs on. One instance keeps
 * the font files it has read for the jobs after.
 */
export class RenderJobRunner {
  private readonly fonts: PdfFonts;

  constructor(
    sources: NonNullable<PdfFontsOptions['sources']>,
    private readonly engine: RenderEngine = docsEngine,
  ) {
    this.fonts = new PdfFonts({ sources, sourcesOnly: true });
  }

  async run<J extends RenderJob>(job: J): Promise<RenderResult<J>> {
    const result =
      job.kind === 'fill' ? await this.fill(job) : await this.pdf(job);
    return result as RenderResult<J>;
  }

  private async fill(
    job: Extract<RenderJob, { kind: 'fill' }>,
  ): Promise<FillOutcome> {
    const measurer = await this.engine.prepareMeasurer(
      withKoreanInFields(job.doc, job.list),
      this.fonts,
    );
    try {
      return this.engine.planFill(
        job.doc,
        job.list,
        job.values,
        job.options,
        (doc) => this.engine.measureDocument(doc, measurer),
      );
    } finally {
      this.engine.disposeMeasureCache(measurer);
    }
  }

  private async pdf(
    job: Extract<RenderJob, { kind: 'pdf' }>,
  ): Promise<DocsPdf> {
    const { doc, images } = job;
    const problems: string[] = [];
    const measurer = await this.engine.prepareMeasurer(doc, this.fonts);
    let pages: number;
    try {
      ({ pages } = this.engine.measureDocument(doc, measurer));
    } finally {
      // The layout would keep the widths as long as the thread lives.
      this.engine.disposeMeasureCache(measurer);
    }
    let unreadable = 0;
    const bytes = await this.engine.exportPdf(doc, {
      fonts: this.fonts,
      metadata: { title: job.title },
      imageFetcher: (src) => {
        const image = images.get(src);
        return image
          ? Promise.resolve(new Blob([image as Uint8Array<ArrayBuffer>]))
          : Promise.reject(new Error('Image left out'));
      },
      onImageError: (src) => {
        // One that was never handed over is reported by whoever left it out.
        if (images.has(src)) unreadable += 1;
      },
    });
    if (unreadable > 0) {
      problems.push(`${unreadable} image(s) could not be read.`);
    }
    const missing = await this.engine.missingGlyphs(doc, this.fonts);
    if (missing.length > 0) {
      const listed = missing.slice(0, MAX_LISTED_GLYPHS).join(' ');
      const more = missing.length > MAX_LISTED_GLYPHS ? ' …' : '';
      problems.push(`No font has these characters: ${listed}${more}`);
    }
    return { bytes, pages, problems };
  }
}

/**
 * `doc` with a Korean letter in every run of a field line. The measurer loads
 * the faces a document's text needs, and an empty cell needs none until an
 * answer is in it: a serif one would then be measured by estimate.
 */
function withKoreanInFields(doc: Document, list: FieldList): Document {
  const ids = new Set(Object.values(list.lines).map((line) => line.block));
  const copy = structuredClone(doc);
  eachBlock(copy, (block) => {
    if (!ids.has(block.id)) return;
    for (const inline of block.inlines) inline.text += '가';
  });
  return copy;
}
