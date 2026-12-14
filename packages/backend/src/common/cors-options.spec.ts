import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { Request } from 'express';
import { corsOptionsDelegate, isPublicBearerPath } from './cors-options';

function optionsFor(url: string): CorsOptions {
  let result: CorsOptions | undefined;
  corsOptionsDelegate('https://app.example')({ url } as Request, (err, o) => {
    expect(err).toBeNull();
    result = o;
  });
  return result!;
}

describe('corsOptionsDelegate', () => {
  it.each([
    '/mcp',
    '/oauth/token',
    '/oauth/register',
    '/oauth/revoke',
    '/.well-known/oauth-protected-resource/mcp',
    '/.well-known/oauth-authorization-server',
  ])('lets any origin call %s, without credentials', (url) => {
    const o = optionsFor(url);
    expect(o.origin).toBe('*');
    expect(o.credentials).toBe(false);
    expect(o.exposedHeaders).toContain('WWW-Authenticate');
    expect(o.allowedHeaders).toContain('Authorization');
  });

  it.each([
    '/api/v1/workspaces/w/documents',
    '/oauth/authorize/decision',
    '/oauth/grants',
    '/auth/refresh',
    '/mcpx',
  ])('keeps %s on the credentialed SPA allow-list', (url) => {
    const o = optionsFor(url);
    expect(o.origin).toEqual(['https://app.example']);
    expect(o.credentials).toBe(true);
  });

  it('matches query strings on public paths', () => {
    expect(isPublicBearerPath('/mcp?x=1')).toBe(true);
    expect(isPublicBearerPath('/oauth/token?x=1')).toBe(true);
  });
});
