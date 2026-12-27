import { ExecutionContext, NotFoundException } from '@nestjs/common';
import { CliAuthStore } from './cli-auth.store';
import { GitHubAuthGuard, GitHubCallbackGuard } from './github-auth.guard';
import { githubAuthConfigured } from './oauth-providers';
import { useSecureCookies } from './oauth-state';

describe('an install without a GitHub OAuth app', () => {
  const saved = { ...process.env };

  beforeEach(() => {
    delete process.env.GITHUB_CLIENT_ID;
    delete process.env.GITHUB_CLIENT_SECRET;
    delete process.env.GITHUB_CALLBACK_URL;
    delete process.env.COOKIE_SECURE;
  });

  afterEach(() => {
    process.env = { ...saved };
  });

  it('needs both the client ID and the secret', () => {
    expect(githubAuthConfigured()).toBe(false);
    process.env.GITHUB_CLIENT_ID = 'id';
    expect(githubAuthConfigured()).toBe(false);
    process.env.GITHUB_CLIENT_SECRET = 'secret';
    // No callback URL: GitHub falls back to the one on the OAuth app.
    expect(githubAuthConfigured()).toBe(true);
  });

  it('answers 404 on both GitHub routes', () => {
    const context = {} as ExecutionContext;
    expect(() =>
      new GitHubAuthGuard(new CliAuthStore()).canActivate(context),
    ).toThrow(NotFoundException);
    expect(() => new GitHubCallbackGuard().canActivate(context)).toThrow(
      NotFoundException,
    );
  });

  describe('session cookies', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production';
    });

    it.each([
      ['http://localhost:8080', false],
      ['https://office.example.com', true],
    ])('follow the site at %s', (url, secure) => {
      process.env.FRONTEND_URL = url;
      expect(useSecureCookies()).toBe(secure);
    });

    it('still obey COOKIE_SECURE', () => {
      process.env.FRONTEND_URL = 'http://office.internal';
      process.env.COOKIE_SECURE = 'true';
      expect(useSecureCookies()).toBe(true);
    });

    it('ignore FRONTEND_URL once GitHub is configured', () => {
      process.env.GITHUB_CLIENT_ID = 'id';
      process.env.GITHUB_CLIENT_SECRET = 'secret';
      process.env.FRONTEND_URL = 'http://office.internal';
      expect(useSecureCookies()).toBe(true);
    });
  });
});
