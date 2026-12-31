import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaService } from '../database/prisma.service';
import { ImageModule } from '../image/image.module';
import { DocsRenderer } from './docs-render.types';
import { PdfExportLinkService } from './pdf-export-link.service';
import { PdfExportController } from './pdf-export.controller';
import { PdfExportService } from './pdf-export.service';
import { PdfImagesService } from './pdf-images.service';
import { WorkerDocsRenderer } from './worker-docs-renderer';

/**
 * Laying docs documents out on the server, and their PDFs
 * (docs/design/docs/docs-fillable-forms.md §3–4).
 */
@Module({
  imports: [AuditModule, ImageModule],
  controllers: [PdfExportController],
  providers: [
    PrismaService,
    PdfExportLinkService,
    PdfExportService,
    PdfImagesService,
    { provide: DocsRenderer, useClass: WorkerDocsRenderer },
  ],
  exports: [DocsRenderer, PdfExportLinkService, PdfExportService],
})
export class DocsRenderModule {}
