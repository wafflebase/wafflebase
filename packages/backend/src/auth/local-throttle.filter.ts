import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { frontendUrl } from '../oauth/oauth-config';
import { safeReturnPath } from './login-return-path';

/**
 * The local sign-in forms are native posts, so the browser shows whatever the
 * rate limiter answers. Send the person back to the form, keeping where they
 * were going, in place of a page of JSON.
 */
@Catch(ThrottlerException)
export class LocalThrottleFilter implements ExceptionFilter {
  catch(_exception: ThrottlerException, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const body = (http.getRequest<Request>().body ?? {}) as Record<
      string,
      unknown
    >;
    const { inviteToken } = body;
    const returnPath = safeReturnPath(
      typeof inviteToken === 'string' && inviteToken
        ? `/invite/${encodeURIComponent(inviteToken)}`
        : body.returnTo,
    );
    const query = new URLSearchParams({ error: 'local_too_many_attempts' });
    if (returnPath) query.set('returnTo', returnPath);
    http
      .getResponse<Response>()
      .redirect(303, `${frontendUrl()}/login?${query.toString()}`);
  }
}
