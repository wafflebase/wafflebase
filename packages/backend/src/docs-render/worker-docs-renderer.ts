import * as path from 'node:path';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import type {
  Document,
  FieldList,
  FieldValue,
  FillOptions,
  FillOutcome,
} from '@wafflebase/docs';
import { pdfFontsMissing } from './docs-render.errors';
import {
  DocsRenderer,
  type DocsPdf,
  type DocsPdfImages,
} from './docs-render.types';
import { missingPdfFonts, pdfFontDir } from './pdf-font-files';
import type { RenderJob, RenderResult } from './render-job';
import { RenderWorkerPool } from './render-worker-pool';

/**
 * JavaScript heap of the render thread. A document past it takes the thread
 * down and nothing else. Buffers (fonts, images) are not counted here.
 */
const MAX_HEAP_MB = 512;

/** Runs {@link DocsRenderer}'s work in a worker thread. */
@Injectable()
export class WorkerDocsRenderer
  extends DocsRenderer
  implements OnModuleDestroy
{
  private readonly fontDir = pdfFontDir();
  private readonly pool = new RenderWorkerPool({
    file: path.join(__dirname, 'render.worker.js'),
    workerData: { fontDir: this.fontDir },
    resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
  });

  planFill(
    doc: Document,
    list: FieldList,
    values: Record<string, FieldValue>,
    options: FillOptions,
  ): Promise<FillOutcome> {
    return this.run({ kind: 'fill', doc, list, values, options });
  }

  exportPdf(
    doc: Document,
    title: string,
    images: DocsPdfImages = new Map(),
  ): Promise<DocsPdf> {
    return this.run({ kind: 'pdf', doc, title, images });
  }

  onModuleDestroy(): Promise<void> {
    return this.pool.close();
  }

  private async run<J extends RenderJob>(job: J): Promise<RenderResult<J>> {
    if (missingPdfFonts(this.fontDir).length > 0) throw pdfFontsMissing();
    return this.pool.run<RenderResult<J>>(job);
  }
}
