import { Injectable } from '@nestjs/common';
import type { OAuthAccessIdentity } from './oauth-token.types';

/**
 * Issues, verifies, rotates and revokes OAuth tokens.
 *
 * Contract stub: `verifyAccessToken` returns the identity for a live
 * `wfo_` token (hash match, not expired, grant not revoked, workspace
 * membership intact) and `null` otherwise. It also bumps the grant's
 * `lastUsedAt`.
 */
@Injectable()
export class OAuthTokenService {
  verifyAccessToken(token: string): Promise<OAuthAccessIdentity | null> {
    void token;
    return Promise.resolve(null);
  }
}
