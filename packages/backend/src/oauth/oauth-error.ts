import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import type { Response } from 'express';

/**
 * An OAuth protocol error (RFC 6749 § 5.2, RFC 7591 § 3.2.2), answered as
 * `{ error, error_description }` instead of Nest's default error body.
 */
export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly description: string,
    readonly status = 400,
    /** Extra response headers, e.g. `WWW-Authenticate` on `invalid_client`. */
    readonly headers: Record<string, string> = {},
  ) {
    super(description);
    this.name = 'OAuthError';
  }
}

/**
 * Renders {@link OAuthError} in the protocol's shape on the token,
 * registration and revocation endpoints. Any other `HttpException` (a
 * throttle `429`, a validation `400`) keeps its status and is reshaped too,
 * so a client only ever parses one error format there.
 */
@Catch(OAuthError, HttpException)
export class OAuthErrorFilter implements ExceptionFilter {
  catch(exception: OAuthError | HttpException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    if (exception instanceof OAuthError) {
      for (const [k, v] of Object.entries(exception.headers)) {
        res.setHeader(k, v);
      }
      res.status(exception.status).json({
        error: exception.error,
        error_description: exception.description,
      });
      return;
    }
    const status = exception.getStatus();
    res.status(status).json({
      error: status >= 500 ? 'server_error' : 'invalid_request',
      error_description: exception.message,
    });
  }
}
