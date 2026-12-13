import { Module } from '@nestjs/common';
import { OAuthTokenService } from './oauth-token.service';

/** OAuth 2.1 authorization server. See docs/design/remote-mcp.md. */
@Module({
  providers: [OAuthTokenService],
  exports: [OAuthTokenService],
})
export class OAuthModule {}
