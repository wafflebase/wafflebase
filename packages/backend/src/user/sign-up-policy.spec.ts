import {
  assertSignUpAllowed,
  emailDomain,
  SignUpRestrictedError,
  signUpPolicy,
} from './sign-up-policy';

describe('signUpPolicy', () => {
  it('is open when nothing is set', () => {
    expect(signUpPolicy({}).restricted).toBe(false);
    expect(
      signUpPolicy({ SIGNUP_MODE: 'open', SIGNUP_ALLOWED_DOMAINS: ' ' })
        .restricted,
    ).toBe(false);
  });

  it('is restricted by either setting', () => {
    expect(signUpPolicy({ SIGNUP_MODE: ' Invite ' }).restricted).toBe(true);
    const policy = signUpPolicy({
      SIGNUP_ALLOWED_DOMAINS: 'Example.com, corp.example,',
    });
    expect(policy.restricted).toBe(true);
    expect([...policy.domains]).toEqual(['example.com', 'corp.example']);
  });

  it.each([
    { SIGNUP_MODE: 'closed' },
    { SIGNUP_ALLOWED_DOMAINS: '@example.com' },
    { SIGNUP_ALLOWED_DOMAINS: '*.example.com' },
    { SIGNUP_ALLOWED_DOMAINS: 'example.com other.com' },
    { SIGNUP_ALLOWED_DOMAINS: 'bücher.example' },
    { SIGNUP_ALLOWED_DOMAINS: ',' },
  ])('refuses to guess at %j', (env) => {
    expect(() => signUpPolicy(env)).toThrow(/SIGNUP_/);
  });
});

describe('emailDomain', () => {
  it.each([
    ['ada@Example.COM', 'example.com'],
    ['"a@example.com"@evil.test', 'evil.test'],
    ['ada@example.com@evil.test', 'evil.test'],
    ['@example.com', null],
    ['ada', null],
    // The Kelvin sign lower-cases to an ASCII k.
    ['ada@\u212Aelvin.test', null],
  ])('%s is %s', (email, domain) => {
    expect(emailDomain(email)).toBe(domain);
  });
});

describe('assertSignUpAllowed', () => {
  const saved = { ...process.env };
  const findUnique = jest.fn();
  const prisma = { workspaceInvite: { findUnique } } as never;
  const active = { disabledAt: null };

  const check = (
    email: string,
    { emailVerified = true, inviteToken = null as string | null } = {},
  ) => assertSignUpAllowed(prisma, { email, emailVerified }, { inviteToken });

  beforeEach(() => {
    findUnique.mockReset().mockResolvedValue(null);
    process.env.SIGNUP_ALLOWED_DOMAINS = 'example.com';
    delete process.env.SIGNUP_MODE;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it('admits a verified address in a listed domain only', async () => {
    await expect(check('ada@EXAMPLE.com')).resolves.toBeUndefined();
    for (const email of [
      'ada@sub.example.com',
      'ada@notexample.com',
      'ada@example.com.evil.test',
      'ada@example.com@evil.test',
    ]) {
      await expect(check(email)).rejects.toThrow(SignUpRestrictedError);
    }
    await expect(
      check('ada@example.com', { emailVerified: false }),
    ).rejects.toThrow(SignUpRestrictedError);
  });

  it('admits the holder of a live invite, and no other token', async () => {
    const withInvite = () => check('ada@x.test', { inviteToken: 't' });
    await expect(withInvite()).rejects.toThrow(SignUpRestrictedError);

    findUnique.mockResolvedValue({ expiresAt: null, creator: active });
    await expect(withInvite()).resolves.toBeUndefined();

    findUnique.mockResolvedValue({ expiresAt: new Date(1), creator: active });
    await expect(withInvite()).rejects.toThrow(SignUpRestrictedError);

    findUnique.mockResolvedValue({
      expiresAt: null,
      creator: { disabledAt: new Date() },
    });
    await expect(withInvite()).rejects.toThrow(SignUpRestrictedError);
  });

  it('admits nobody by domain in invite mode without a list', async () => {
    delete process.env.SIGNUP_ALLOWED_DOMAINS;
    process.env.SIGNUP_MODE = 'invite';
    await expect(check('ada@example.com')).rejects.toThrow(
      SignUpRestrictedError,
    );
  });

  it('admits an account the operator configured', async () => {
    await expect(
      assertSignUpAllowed(
        prisma,
        { email: 'root@x.test', emailVerified: false },
        { operatorConfigured: true },
      ),
    ).resolves.toBeUndefined();
  });
});
