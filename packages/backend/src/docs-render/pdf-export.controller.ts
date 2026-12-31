import { Controller, Get, Head, Logger, Param, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { encodeRfc5987 } from '../document/file-response.util';
import { DocsRenderError } from './docs-render.errors';
import { PdfExportLinkService } from './pdf-export-link.service';
import { PdfExportService } from './pdf-export.service';

/** Per address: each open renders a document. */
const DOWNLOAD_THROTTLE = { default: { ttl: 60_000, limit: 30 } };

const NOT_FOUND =
  'This link does not work any more. Ask for a new one.\n' +
  '이 링크는 더 이상 쓸 수 없습니다. 새 링크를 요청해 주세요.\n';
const BUSY =
  'The server is busy. Try this link again in a few seconds.\n' +
  '서버가 바쁩니다. 잠시 후 이 링크를 다시 열어 주세요.\n';
const FAILED =
  'The PDF could not be made. Open the document, or ask for a new link.\n' +
  '파일을 만들지 못했습니다. 문서를 직접 열거나 새 링크를 요청해 주세요.\n';

/**
 * `GET /exports/pdf/:token`: the PDF behind a link of `docs_export_pdf`, made
 * when it is opened. No sign-in; `PdfExportLinkService` decides.
 *
 * Whatever is wrong with a link, the answer is the same 404: a stranger learns
 * neither that a document exists nor why it cannot be had. Whoever holds a
 * working link is told when the PDF fails. That costs a use, so a document that
 * always fails is not rendered without end.
 */
@Controller('exports/pdf')
@Throttle(DOWNLOAD_THROTTLE)
export class PdfExportController {
  private readonly logger = new Logger(PdfExportController.name);

  constructor(
    private readonly links: PdfExportLinkService,
    private readonly exports: PdfExportService,
  ) {}

  // Before the `GET`, which would answer `HEAD` too, and spend a use on it.
  @Head(':token')
  async head(
    @Param('token') token: string,
    @Res() res: Response,
  ): Promise<void> {
    setPrivateHeaders(res);
    const document = await this.links.peek(token).catch(() => null);
    if (document) setPdfHeaders(res, document.title);
    res.status(document ? 200 : 404).end();
  }

  @Get(':token')
  async download(
    @Param('token') token: string,
    @Res() res: Response,
  ): Promise<void> {
    setPrivateHeaders(res);
    let documentId: string | undefined;
    try {
      const document = await this.links.use(token);
      if (document) {
        documentId = document.id;
        const { bytes } = await this.exports.render(document);
        setPdfHeaders(res, document.title);
        res.end(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
        return;
      }
    } catch (error) {
      const code = error instanceof DocsRenderError ? error.code : undefined;
      // Not the message: it may quote the document or a query with the hash.
      this.logger.error(
        `PDF download failed: document=${documentId ?? 'unknown'} ` +
          (code ?? (error instanceof Error ? error.name : 'unknown error')),
      );
      if (code === 'RENDERER_BUSY') {
        await this.links.giveBack(token).catch(() => undefined);
        res.setHeader(
          'Retry-After',
          (error as DocsRenderError).retryAfter ?? 5,
        );
        res.status(503).type('text/plain').send(BUSY);
        return;
      }
      if (documentId !== undefined) {
        res.status(500).type('text/plain').send(FAILED);
        return;
      }
    }
    res.status(404).type('text/plain').send(NOT_FOUND);
  }
}

function setPrivateHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function setPdfHeaders(res: Response, title: string): void {
  // A path separator or control character in a name is the client's to
  // mangle, so it gets none.
  // eslint-disable-next-line no-control-regex
  const name = title.replace(/[\u0000-\u001f\u007f/\\]+/g, ' ').trim();
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="document.pdf"; filename*=UTF-8''${encodeRfc5987(
      `${name || 'document'}.pdf`,
    )}`,
  );
}
