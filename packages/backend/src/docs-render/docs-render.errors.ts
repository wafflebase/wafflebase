import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';

export type DocsRenderErrorCode =
  | 'RENDERER_BUSY'
  | 'RENDER_TIMEOUT'
  | 'RENDER_FAILED'
  | 'PDF_FONTS_MISSING';

/**
 * A document could not be laid out. Always the server's side of things, so a
 * 503. The message never carries the engine's own error text, which may quote
 * the document.
 */
export class DocsRenderError extends ServiceUnavailableException {
  constructor(
    readonly code: DocsRenderErrorCode,
    message: string,
    /** Seconds, for `Retry-After`. */
    readonly retryAfter?: number,
  ) {
    super({
      statusCode: 503,
      error: 'Service Unavailable',
      code,
      message,
    });
    this.name = 'DocsRenderError';
  }
}

export const rendererBusy = () =>
  new DocsRenderError(
    'RENDERER_BUSY',
    'The document renderer is busy; retry in a few seconds.',
    5,
  );

export const pdfFontsMissing = () =>
  new DocsRenderError(
    'PDF_FONTS_MISSING',
    'This server has no fonts to lay documents out with. Its operator can ' +
      'add them with: pnpm --filter @wafflebase/backend fonts:pdf',
  );

/**
 * Answers a {@link DocsRenderError} with its `Retry-After`, which an exception
 * cannot set itself. For controllers that use `DocsRenderer`.
 */
@Catch(DocsRenderError)
export class DocsRenderErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('DocsRender');

  catch(error: DocsRenderError, host: ArgumentsHost): void {
    this.logger.warn(`Render refused: ${error.code}`);
    const res = host.switchToHttp().getResponse<Response>();
    if (error.retryAfter) res.setHeader('Retry-After', error.retryAfter);
    res.status(error.getStatus()).json(error.getResponse());
  }
}
