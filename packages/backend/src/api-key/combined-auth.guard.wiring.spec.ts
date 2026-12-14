import { Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../database/prisma.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { OAuthModule } from '../oauth/oauth.module';
import { OAuthTokenService } from '../oauth/oauth-token.service';
import { ApiKeyAuthGuard } from './api-key-auth.guard';
import { CombinedAuthGuard } from './combined-auth.guard';

/**
 * `CombinedAuthGuard` takes `OAuthTokenService` as `@Optional()` and fails
 * closed without it, so a DI gap would 401 every OAuth call on `/api/v1`
 * with every unit test green. Feature modules (e.g. `ApiV1Module`) provide
 * the guard themselves and never import `OAuthModule`; this proves the
 * `@Global` export reaches such a module.
 */
@Module({
  providers: [CombinedAuthGuard, JwtAuthGuard, ApiKeyAuthGuard],
  exports: [CombinedAuthGuard],
})
class FeatureModule {}

describe('CombinedAuthGuard wiring', () => {
  it('receives OAuthTokenService in a module that does not import OAuthModule', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [OAuthModule, FeatureModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(WorkspaceService)
      .useValue({})
      .compile();
    const guard = moduleRef.get(CombinedAuthGuard);
    const tokens = (guard as unknown as { oauthTokens?: unknown }).oauthTokens;
    expect(tokens).toBeInstanceOf(OAuthTokenService);
    await moduleRef.close();
  });
});
