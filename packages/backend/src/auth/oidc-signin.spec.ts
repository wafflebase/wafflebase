import { Logger } from '@nestjs/common';
import {
  FakeOidcProvider,
  type FakeSignIn,
} from '../../test/helpers/fake-oidc-provider';
import type { PrismaService } from '../database/prisma.service';
import type { UserService } from '../user/user.service';
import { createWebOAuthState } from './oauth-state';
import { describeOidcError, OidcSignInService } from './oidc-signin';

const CALLBACK = 'https://api.example.com/auth/oidc/callback';

/**
 * The protocol half, against a real (in-process) provider. What an identity
 * resolves to is `test/oidc-and-suspension.e2e-spec.ts`, which has a database.
 */
describe('OidcSignInService', () => {
  const saved = { ...process.env };
  const provider = new FakeOidcProvider();
  let service: OidcSignInService;

  beforeAll(() => provider.start());
  afterAll(() => provider.stop());
  beforeEach(() => {
    provider.down = false;
    provider.discoveries = 0;
    provider.configure(process.env, CALLBACK);
    delete process.env.OIDC_SCOPES;
    delete process.env.OIDC_TRUST_EMAIL;
    service = new OidcSignInService({} as PrismaService, {} as UserService);
  });
  afterEach(() => {
    process.env = { ...saved };
    jest.restoreAllMocks();
  });

  const ada = { sub: 'sub-1', email: 'ada@example.com', email_verified: true };

  async function run(signIn: Partial<FakeSignIn> = {}) {
    const login = createWebOAuthState();
    const url = await service.authorizationUrl(login);
    const search = provider.signIn(url, { claims: ada, ...signIn });
    return service.identify(search, login.state, login.secret);
  }

  it('asks for a code with PKCE, state and nonce', async () => {
    const login = createWebOAuthState();
    process.env.OIDC_SCOPES = 'email groups';
    const params = new URL(await service.authorizationUrl(login)).searchParams;
    expect(Object.fromEntries(params)).toMatchObject({
      response_type: 'code',
      client_id: provider.clientId,
      redirect_uri: CALLBACK,
      scope: 'openid email groups',
      state: login.state,
      code_challenge_method: 'S256',
    });
    expect(params.get('nonce')).toBeTruthy();
    expect(params.get('code_challenge')).toBeTruthy();
    expect(params.toString()).not.toContain(login.secret);
  });

  it('reads the identity of a good login', async () => {
    await expect(
      run({
        claims: {
          ...ada,
          name: 'Ada',
          picture: 'https://img.example.com/a.png',
        },
      }),
    ).resolves.toEqual({
      issuer: provider.issuer,
      subject: 'sub-1',
      email: 'ada@example.com',
      emailVerified: true,
      name: 'Ada',
      photo: 'https://img.example.com/a.png',
    });
  });

  const past = Math.floor(Date.now() / 1000) - 3600;
  it.each<[string, Partial<FakeSignIn>]>([
    ['another nonce', { tamper: { nonce: 'other' } }],
    ['no nonce', { tamper: { nonce: undefined } }],
    ['another audience', { tamper: { aud: 'somebody-else' } }],
    ['another issuer', { tamper: { iss: 'https://evil.test' } }],
    ['an expired token', { tamper: { iat: past - 60, exp: past } }],
    ['no subject', { tamper: { sub: undefined } }],
    ['a signature by another key', { wrongKey: true }],
  ])('refuses %s', async (_label, signIn) => {
    await expect(run(signIn)).rejects.toThrow();
  });

  it('refuses a code finished by another browser’s secret', async () => {
    const mine = createWebOAuthState();
    const theirs = createWebOAuthState();
    const search = provider.signIn(await service.authorizationUrl(theirs), {
      claims: ada,
    });
    await expect(
      service.identify(search, mine.state, mine.secret),
    ).rejects.toThrow();
    // Even with the right state, the PKCE verifier and nonce are not theirs.
    const again = provider.signIn(await service.authorizationUrl(theirs), {
      claims: ada,
    });
    await expect(
      service.identify(again, theirs.state, mine.secret),
    ).rejects.toThrow();
  });

  describe('the email claim', () => {
    const verified = async (claims: Record<string, unknown>) =>
      (await run({ claims: { sub: 's', email: 'a@b.test', ...claims } }))
        .emailVerified;

    it('counts only what the provider says is verified', async () => {
      expect(await verified({ email_verified: 'true' })).toBe(true);
      expect(await verified({ email_verified: false })).toBe(false);
      expect(await verified({ email_verified: 1 })).toBe(false);
      expect(await verified({})).toBe(false);
    });

    it('trusts silence, not a denial, under OIDC_TRUST_EMAIL', async () => {
      process.env.OIDC_TRUST_EMAIL = 'true';
      expect(await verified({})).toBe(true);
      expect(await verified({ email_verified: false })).toBe(false);
    });

    it('takes the address and its flag from one source', async () => {
      await expect(
        run({
          claims: { sub: 's' },
          userinfo: { email: 'a@b.test', email_verified: true },
        }),
      ).resolves.toMatchObject({ email: 'a@b.test', emailVerified: true });

      // The flag beside another address does not vouch for this one.
      await expect(
        run({
          claims: { sub: 's', email: 'victim@b.test' },
          userinfo: { email: 'a@b.test', email_verified: true },
        }),
      ).resolves.toMatchObject({ email: 'a@b.test' });
    });

    it('ignores userinfo about somebody else', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const identity = await run({
        claims: { sub: 's' },
        userinfo: { sub: 'other', email: 'a@b.test', email_verified: true },
      });
      expect(identity).toMatchObject({ emailVerified: false });
      expect(identity.email).toBeUndefined();
    });
  });

  it('discovers lazily, once, and recovers from an outage', async () => {
    expect(provider.discoveries).toBe(0);
    provider.down = true;
    await expect(
      service.authorizationUrl(createWebOAuthState()),
    ).rejects.toThrow();

    provider.down = false;
    await Promise.all([run(), run()]);
    expect(provider.discoveries).toBe(1);

    // Refreshed after an hour, and an outage then costs nothing.
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const later = Date.now() + 61 * 60_000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    provider.down = true;
    await expect(
      service.authorizationUrl(createWebOAuthState()),
    ).resolves.toContain(provider.issuer);
  });

  it('logs an error by name and code only', () => {
    const error = Object.assign(new Error('secret body'), {
      code: 'OAUTH_X',
      error: 'spaces are not a code',
      cause: { id_token: 'x' },
    });
    expect(describeOidcError(error)).toBe('Error OAUTH_X');
    expect(describeOidcError(undefined)).toBe('');
  });
});
