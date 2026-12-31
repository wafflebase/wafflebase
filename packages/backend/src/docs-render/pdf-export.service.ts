import { Injectable } from '@nestjs/common';
import type { Document as DocsDocument } from '@wafflebase/docs';
import { readDocsRoot, type DocsYorkieRoot } from '../yorkie/docs-tree';
import { YORKIE_DOC_KEY_PREFIXES } from '../yorkie/yorkie-doc-key';
import { YorkieService } from '../yorkie/yorkie.service';
import { DocsRenderer, type DocsPdf } from './docs-render.types';
import { PdfImagesService } from './pdf-images.service';

export interface RenderedDocument extends DocsPdf {
  /** The content the PDF shows. */
  doc: DocsDocument;
}

/** Renders the current content of a stored `doc` document. */
@Injectable()
export class PdfExportService {
  constructor(
    private readonly yorkieService: YorkieService,
    private readonly images: PdfImagesService,
    private readonly renderer: DocsRenderer,
  ) {}

  /** The caller has checked that it is a live `doc` they may read. */
  async render(document: {
    id: string;
    title: string;
    workspaceId: string;
  }): Promise<RenderedDocument> {
    const doc = await this.yorkieService.withDocument<
      DocsDocument,
      DocsYorkieRoot
    >(document.id, (yorkieDoc) => readDocsRoot(yorkieDoc.getRoot()), {
      docKeyPrefix: YORKIE_DOC_KEY_PREFIXES.doc,
      syncMode: 'readonly',
    });
    const { images, problems } = await this.images.load(
      doc,
      document.workspaceId,
    );
    const pdf = await this.renderer.exportPdf(doc, document.title, images);
    return { ...pdf, doc, problems: [...problems, ...pdf.problems] };
  }
}
