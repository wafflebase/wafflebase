import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { OAuthAuthorizeService } from './oauth-authorize.service';
import { OAuthClientService } from './oauth-client.service';
import { frontendOrigin } from './oauth-config';
import { OAuthError, OAuthErrorFilter } from './oauth-error';
import { OAuthTokenService } from './oauth-token.service';
import { ConsentDecisionDto } from './oauth.dto';

/**
 * Per-IP pace of dynamic client registration. Agent hosts register from a
 * shared egress, so this is a spam brake rather than a tight cap; unused
 * registrations are pruned after 30 days (`OAuthPruneService`).
 */
const REGISTER_THROTTLE = { default: { ttl: 60_000, limit: 20 } };
/**
 * `/oauth/authorize` is unauthenticated and may fetch a client metadata
 * document, so it gets its own per-IP ceiling below the global one.
 */
const AUTHORIZE_THROTTLE = { default: { ttl: 60_000, limit: 30 } };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) =>
    c === '&'
      ? '&amp;'
      : c === '<'
        ? '&lt;'
        : c === '>'
          ? '&gt;'
          : c === '"'
            ? '&quot;'
            : '&#39;',
  );
}

function errorPage(message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Authorization error</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1>Cannot connect this app</h1><p>${escapeHtml(message)}</p><p>Ask the app's developer to check its Wafflebase connection settings.</p></body></html>`;
}

/** OAuth 2.1 authorization server endpoints (docs/design/remote-mcp.md). */
@Controller('oauth')
export class OAuthController {
  constructor(
    private readonly authorizeService: OAuthAuthorizeService,
    private readonly clients: OAuthClientService,
    private readonly tokens: OAuthTokenService,
  ) {}

  /**
   * Browser entry point. Never consents on its own: a valid request is
   * parked and the browser is sent to the SPA's consent page.
   */
  @Get('authorize')
  @Throttle(AUTHORIZE_THROTTLE)
  async authorize(
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
  ): Promise<void> {
    const outcome = await this.authorizeService.authorize(query);
    res.setHeader('Cache-Control', 'no-store');
    if (outcome.kind === 'redirect') {
      res.redirect(302, outcome.url);
      return;
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    );
    res.setHeader('X-Frame-Options', 'DENY');
    res.status(400).type('html').send(errorPage(outcome.message));
  }

  @Get('authorize/requests/:id')
  @UseGuards(JwtAuthGuard)
  @Header('Cache-Control', 'no-store')
  getRequest(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.authorizeService.getRequest(id, Number(req.user.id));
  }

  /**
   * The consent decision. Besides the SameSite session cookie, the
   * `Origin` must be the SPA's: a cross-site form post cannot forge it.
   */
  @Post('authorize/decision')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @Header('Cache-Control', 'no-store')
  decide(
    @Body() body: ConsentDecisionDto,
    @Headers('origin') origin: string | undefined,
    @Req() req: AuthenticatedRequest,
  ) {
    const expected = frontendOrigin();
    if (!origin || !expected || origin !== expected) {
      throw new ForbiddenException('Cross-origin consent is not allowed');
    }
    return this.authorizeService.decide(body, Number(req.user.id));
  }

  /** Form-urlencoded (RFC 6749) or JSON. */
  @Post('token')
  @HttpCode(200)
  @UseFilters(OAuthErrorFilter)
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  async token(
    @Body() body: Record<string, unknown> | undefined,
    @Headers('authorization') authorization: string | undefined,
  ) {
    const params = body ?? {};
    const client = await this.clients.authenticate({
      authorization,
      clientId: params.client_id,
      clientSecret: params.client_secret,
    });
    switch (params.grant_type) {
      case 'authorization_code':
        return this.tokens.exchangeCode(client, params);
      case 'refresh_token':
        return this.tokens.refresh(client, params);
      case undefined:
        throw new OAuthError('invalid_request', 'grant_type is required');
      default:
        throw new OAuthError(
          'unsupported_grant_type',
          'grant_type must be authorization_code or refresh_token',
        );
    }
  }

  /** RFC 7591 dynamic client registration (public clients only). */
  @Post('register')
  @HttpCode(201)
  @Throttle(REGISTER_THROTTLE)
  @UseFilters(OAuthErrorFilter)
  @Header('Cache-Control', 'no-store')
  register(@Body() body: unknown) {
    return this.clients.register(body);
  }

  /** RFC 7009 token revocation. Always 200 for an authenticated client. */
  @Post('revoke')
  @HttpCode(200)
  @UseFilters(OAuthErrorFilter)
  @Header('Cache-Control', 'no-store')
  async revoke(
    @Body() body: Record<string, unknown> | undefined,
    @Headers('authorization') authorization: string | undefined,
  ) {
    const params = body ?? {};
    const client = await this.clients.authenticate({
      authorization,
      clientId: params.client_id,
      clientSecret: params.client_secret,
    });
    await this.tokens.revoke(client, params.token);
    return {};
  }

  @Get('grants')
  @UseGuards(JwtAuthGuard)
  @Header('Cache-Control', 'no-store')
  listGrants(@Req() req: AuthenticatedRequest) {
    return this.tokens.listGrants(Number(req.user.id));
  }

  @Delete('grants/:id')
  @HttpCode(204)
  @UseGuards(JwtAuthGuard)
  async revokeGrant(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    await this.tokens.revokeGrant(Number(req.user.id), id);
  }
}
