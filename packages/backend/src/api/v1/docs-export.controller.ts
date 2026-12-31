import {
  BadRequestException,
  Controller,
  Param,
  Post,
  Req,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedRequest } from '../../auth/auth.types';
import { CombinedAuthGuard } from '../../api-key/combined-auth.guard';
import { DocsRenderErrorFilter } from '../../docs-render/docs-render.errors';
import { readExportFields } from '../../docs-render/export-fields';
import { PdfExportLinkService } from '../../docs-render/pdf-export-link.service';
import { PdfExportService } from '../../docs-render/pdf-export.service';
import { DocumentService } from '../../document/document.service';
import { UserThrottlerGuard } from '../../notification/user-throttler.guard';
import { ApiKeyWriteScopeGuard } from './api-key-write-scope.guard';
import { WorkspaceScopeGuard } from './workspace-scope.guard';

/** An export lays a whole document out; "Use template" has the same pace. */
const EXPORT_THROTTLE = { default: { ttl: 60_000, limit: 20 } };

export interface PdfExportResponse {
  /** Downloads the PDF without signing in, a few times, until `expiresAt`. */
  url: string;
  expiresAt: string;
  pages: number;
  /** Pages of the blank form; null for a document without a field list. */
  expectedPages: number | null;
  missingRequired: string[];
  personOnly: string[];
  problems: string[];
}

/**
 * `POST .../documents/:documentId/exports/pdf`: a short-lived download link
 * for a `doc` document's PDF (docs/design/docs/docs-fillable-forms.md §3).
 *
 * The document is rendered here once, to say what is wrong with the result
 * before anyone opens it. That PDF is dropped: the link renders again, so no
 * copy is stored.
 */
@Controller('api/v1/workspaces/:workspaceId/documents/:documentId/exports')
@UseGuards(CombinedAuthGuard, WorkspaceScopeGuard, ApiKeyWriteScopeGuard)
@UseFilters(DocsRenderErrorFilter)
export class ApiV1DocsExportController {
  constructor(
    private readonly documentService: DocumentService,
    private readonly pdfExport: PdfExportService,
    private readonly links: PdfExportLinkService,
  ) {}

  @Post('pdf')
  @UseGuards(UserThrottlerGuard)
  @Throttle(EXPORT_THROTTLE)
  async pdf(
    @Param('workspaceId') workspaceId: string,
    @Param('documentId') documentId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<PdfExportResponse> {
    const document = await this.documentService.getDocumentOrThrow({
      id: documentId,
      workspaceId,
    });
    if (document.type !== 'doc') {
      throw new BadRequestException(
        `PDF export takes doc documents; "${documentId}" is a "${document.type}" document.`,
      );
    }
    const { doc, pages, problems } = await this.pdfExport.render(document);
    const fields = readExportFields(doc, storedFieldList(document));
    const { url, expiresAt } = await this.links.create(
      document,
      Number(req.user.id),
    );
    return {
      url,
      expiresAt: expiresAt.toISOString(),
      pages,
      expectedPages: fields.expectedPages,
      missingRequired: fields.missingRequired,
      personOnly: fields.personOnly,
      problems: [...problems, ...fields.problems],
    };
  }
}

/** The `fieldList` column, which the field routes' migration adds. */
function storedFieldList(document: object): unknown {
  return (document as { fieldList?: unknown }).fieldList;
}
