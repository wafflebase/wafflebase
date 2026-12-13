import { Global, Module } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { OAuthAuthorizeService } from './oauth-authorize.service';
import { OAuthClientService } from './oauth-client.service';
import { OAuthMetadataController } from './oauth-metadata.controller';
import { OAuthPruneService } from './oauth-prune.service';
import { OAuthTokenService } from './oauth-token.service';
import { OAuthController } from './oauth.controller';

/**
 * OAuth 2.1 authorization server. See docs/design/remote-mcp.md.
 *
 * Global so `CombinedAuthGuard` — mounted by controllers in many modules —
 * can resolve `OAuthTokenService` without each of them importing this one.
 */
@Global()
@Module({
  controllers: [OAuthMetadataController, OAuthController],
  providers: [
    PrismaService,
    OAuthClientService,
    OAuthAuthorizeService,
    OAuthTokenService,
    OAuthPruneService,
  ],
  exports: [OAuthTokenService],
})
export class OAuthModule {}
