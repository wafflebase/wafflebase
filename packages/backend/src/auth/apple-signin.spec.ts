import { generateKeyPairSync, type KeyObject, sign, verify } from 'node:crypto';
import {
  appleDisplayName,
  appleNonceFor,
  AppleSignInError,
  AppleSignInService,
  appleStateCookieName,
  appleStateCookieOptions,
  openAppleRefreshToken,
  sealAppleRefreshToken,
} from './apple-signin';

const CLIENT_ID = 'io.wafflebase.web';
const NONCE = appleNonceFor('cookie-secret');

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherRsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });

function b64(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** An RS256 JWS, signed by `key` (Apple's, unless a case says otherwise). */
function idToken(
  claims: Record<string, unknown> = {},
  {
    key = rsa.privateKey,
    header = { alg: 'RS256', kid: 'k1' },
  }: { key?: KeyObject; header?: Record<string, unknown> } = {},
): string {
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64(header)}.${b64({
    iss: 'https://appleid.apple.com',
    aud: CLIENT_ID,
    exp: now + 600,
    iat: now,
    sub: '001234.abcdef',
    email: 'ada@privaterelay.appleid.com',
    email_verified: 'true',
    nonce: NONCE,
    ...claims,
  })}`;
  const signature = sign('sha256', Buffer.from(input), key);
  return `${input}.${signature.toString('base64url')}`;
}

function jwks(kid = 'k1', publicKey: KeyObject = rsa.publicKey) {
  return { keys: [{ ...publicKey.export({ format: 'jwk' }), kid }] };
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

/** The service with its HTTP seam replaced. */
function service(fetchMock: jest.Mock) {
  const apple = new AppleSignInService();
  (apple as unknown as { fetch: jest.Mock }).fetch = fetchMock;
  return apple;
}

describe('AppleSignInService', () => {
  const saved = { ...process.env };

  beforeEach(() => {
    process.env.APPLE_SIGNIN_CLIENT_ID = CLIENT_ID;
    process.env.APPLE_SIGNIN_TEAM_ID = 'WRGGVTC2RN';
    process.env.APPLE_SIGNIN_KEY_ID = 'KEY123';
    // As an `.env` holds it: one line, `\n` escapes.
    process.env.APPLE_SIGNIN_PRIVATE_KEY = (
      ec.privateKey.export({ format: 'pem', type: 'pkcs8' }) as string
    ).replace(/\n/g, '\\n');
    process.env.APPLE_SIGNIN_CALLBACK_URL =
      'https://api.example.com/auth/apple/callback';
  });

  afterEach(() => {
    process.env = { ...saved };
  });

  describe('authorizationUrl', () => {
    it('asks for a code by form_post, with state and nonce', () => {
      const url = new URL(
        service(jest.fn()).authorizationUrl('web.state', 'the-nonce'),
      );
      expect(url.origin + url.pathname).toBe(
        'https://appleid.apple.com/auth/authorize',
      );
      expect(Object.fromEntries(url.searchParams)).toEqual({
        response_type: 'code',
        response_mode: 'form_post',
        client_id: CLIENT_ID,
        redirect_uri: 'https://api.example.com/auth/apple/callback',
        scope: 'name email',
        state: 'web.state',
        nonce: 'the-nonce',
      });
    });
  });

  describe('revoke', () => {
    it('posts the refresh token to Apple with a client secret', async () => {
      const fetchMock = jest.fn(() =>
        Promise.resolve(new Response(null, { status: 200 })),
      );
      await service(fetchMock).revoke('r.abc');
      const [url, init] = fetchMock.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ];
      expect(url).toBe('https://appleid.apple.com/auth/revoke');
      expect(init.method).toBe('POST');
      const form = new URLSearchParams(init.body as string);
      expect(form.get('client_id')).toBe(CLIENT_ID);
      expect(form.get('token')).toBe('r.abc');
      expect(form.get('token_type_hint')).toBe('refresh_token');
      expect(form.get('client_secret')?.split('.')).toHaveLength(3);
    });

    it('fails when Apple refuses', async () => {
      const fetchMock = jest.fn(() =>
        Promise.resolve(jsonResponse({ error: 'invalid_client' }, 400)),
      );
      await expect(service(fetchMock).revoke('r.abc')).rejects.toThrow(
        /400 \(invalid_client\)/,
      );
    });
  });

  describe('sealAppleRefreshToken', () => {
    it('round-trips under the secrets key', () => {
      process.env.WAFFLEBASE_SECRETS_ENCRYPTION_KEY = '22'.repeat(32);
      const sealed = sealAppleRefreshToken('r.abc');
      expect(sealed).not.toBeNull();
      expect(sealed).not.toContain('r.abc');
      expect(openAppleRefreshToken(sealed!)).toBe('r.abc');
    });

    it('keeps nothing without a key', () => {
      delete process.env.WAFFLEBASE_SECRETS_ENCRYPTION_KEY;
      delete process.env.DATASOURCE_ENCRYPTION_KEY;
      expect(sealAppleRefreshToken('r.abc')).toBeNull();
    });
  });

  describe('clientSecret', () => {
    it('is an ES256 JWT from the team about the client, signed by the key', () => {
      const now = Date.UTC(2026, 11, 2);
      const token = service(jest.fn()).clientSecret(now);
      const [h, p, s] = token.split('.');
      expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({
        alg: 'ES256',
        kid: 'KEY123',
      });
      const iat = Math.floor(now / 1000);
      expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toEqual({
        iss: 'WRGGVTC2RN',
        iat,
        exp: iat + 300,
        aud: 'https://appleid.apple.com',
        sub: CLIENT_ID,
      });
      expect(
        verify(
          'sha256',
          Buffer.from(`${h}.${p}`),
          { key: ec.publicKey, dsaEncoding: 'ieee-p1363' },
          Buffer.from(s, 'base64url'),
        ),
      ).toBe(true);
    });
  });

  describe('identify', () => {
    it('redeems the code and returns the verified identity', async () => {
      const fetchMock = jest.fn((url: string) =>
        url.endsWith('/auth/token')
          ? Promise.resolve(jsonResponse({ id_token: idToken() }))
          : Promise.resolve(jsonResponse(jwks())),
      );
      const identity = await service(fetchMock).identify('the-code', NONCE);
      expect(identity).toEqual({
        sub: '001234.abcdef',
        email: 'ada@privaterelay.appleid.com',
        emailVerified: true,
      });

      const [tokenUrl, init] = fetchMock.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ];
      expect(tokenUrl).toBe('https://appleid.apple.com/auth/token');
      expect(init.method).toBe('POST');
      const form = new URLSearchParams(init.body as string);
      expect(form.get('grant_type')).toBe('authorization_code');
      expect(form.get('code')).toBe('the-code');
      expect(form.get('client_id')).toBe(CLIENT_ID);
      expect(form.get('redirect_uri')).toBe(
        'https://api.example.com/auth/apple/callback',
      );
      expect(form.get('client_secret')?.split('.')).toHaveLength(3);
    });

    it('passes on the refresh token, for revocation later', async () => {
      const fetchMock = jest.fn((url: string) =>
        url.endsWith('/auth/token')
          ? Promise.resolve(
              jsonResponse({ id_token: idToken(), refresh_token: 'r.abc' }),
            )
          : Promise.resolve(jsonResponse(jwks())),
      );
      const identity = await service(fetchMock).identify('the-code', NONCE);
      expect(identity.refreshToken).toBe('r.abc');
    });

    it('fails when the token endpoint refuses the code', async () => {
      const fetchMock = jest.fn(() =>
        Promise.resolve(jsonResponse({ error: 'invalid_grant' }, 400)),
      );
      await expect(
        service(fetchMock).identify('spent-code', NONCE),
      ).rejects.toThrow(/400 \(invalid_grant\)/);
    });

    it('fails when the private key cannot sign', async () => {
      process.env.APPLE_SIGNIN_PRIVATE_KEY = 'not a key';
      const fetchMock = jest.fn();
      await expect(service(fetchMock).identify('code', NONCE)).rejects.toThrow(
        AppleSignInError,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('verifyIdToken', () => {
    const keysOnly = () => jest.fn(() => Promise.resolve(jsonResponse(jwks())));

    it('accepts a token Apple signed for this client and login', async () => {
      await expect(
        service(keysOnly()).verifyIdToken(idToken(), NONCE),
      ).resolves.toMatchObject({ sub: '001234.abcdef', emailVerified: true });
    });

    it('reads email_verified as a boolean too, and absence as unverified', async () => {
      const apple = service(keysOnly());
      await expect(
        apple.verifyIdToken(idToken({ email_verified: true }), NONCE),
      ).resolves.toMatchObject({ emailVerified: true });
      await expect(
        apple.verifyIdToken(
          idToken({ email_verified: undefined, email: undefined }),
          NONCE,
        ),
      ).resolves.toEqual({
        sub: '001234.abcdef',
        email: undefined,
        emailVerified: false,
      });
    });

    it.each([
      ['a wrong audience', { aud: 'com.someone.else' }],
      ['an audience list without this client', { aud: ['a', 'b'] }],
      ['a wrong issuer', { iss: 'https://evil.example' }],
      ['an expired token', { exp: Math.floor(Date.now() / 1000) - 3600 }],
      ['no exp', { exp: undefined }],
      [
        'a token issued in the future',
        { iat: Math.floor(Date.now() / 1000) + 3600 },
      ],
      ['another login’s nonce', { nonce: appleNonceFor('someone-else') }],
      ['no nonce', { nonce: undefined }],
      ['no sub', { sub: undefined }],
    ])('refuses %s', async (_label, claims) => {
      await expect(
        service(keysOnly()).verifyIdToken(idToken(claims), NONCE),
      ).rejects.toThrow(AppleSignInError);
    });

    it('accepts an audience list that includes this client', async () => {
      await expect(
        service(keysOnly()).verifyIdToken(
          idToken({ aud: ['other', CLIENT_ID] }),
          NONCE,
        ),
      ).resolves.toMatchObject({ sub: '001234.abcdef' });
    });

    it('refuses a token signed by any other key', async () => {
      await expect(
        service(keysOnly()).verifyIdToken(
          idToken({}, { key: otherRsa.privateKey }),
          NONCE,
        ),
      ).rejects.toThrow(/signature/);
    });

    it('refuses alg none and HS256 before looking up a key', async () => {
      const fetchMock = keysOnly();
      const apple = service(fetchMock);
      const [, payload] = idToken().split('.');
      for (const alg of ['none', 'HS256', 'ES256']) {
        await expect(
          apple.verifyIdToken(`${b64({ alg, kid: 'k1' })}.${payload}.`, NONCE),
        ).rejects.toThrow(/alg/);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refuses something that is not a JWS', async () => {
      const apple = service(keysOnly());
      for (const token of ['', 'a.b', 'a.b.c.d', '!!.!!.!!']) {
        await expect(apple.verifyIdToken(token, NONCE)).rejects.toThrow(
          AppleSignInError,
        );
      }
    });

    it('refetches the keys for an unknown kid, at most once a minute', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(jsonResponse(jwks('k1')))
        .mockResolvedValue(jsonResponse(jwks('k2', otherRsa.publicKey)));
      const apple = service(fetchMock);
      await apple.verifyIdToken(idToken(), NONCE);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Apple rotated to `k2`, but the last fetch was moments ago: no new
      // request, so a stream of made-up kids is not a request amplifier.
      const rotated = idToken(
        {},
        { key: otherRsa.privateKey, header: { alg: 'RS256', kid: 'k2' } },
      );
      await expect(apple.verifyIdToken(rotated, NONCE)).rejects.toThrow(
        /no Apple key/,
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const now = Date.now();
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 61_000);
      try {
        await expect(
          apple.verifyIdToken(rotated, NONCE),
        ).resolves.toMatchObject({ sub: '001234.abcdef' });
        expect(fetchMock).toHaveBeenCalledTimes(2);
      } finally {
        clock.mockRestore();
      }
    });

    it('keeps the cached keys when a refetch fails', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(jsonResponse(jwks('k1')))
        .mockRejectedValue(new Error('offline'));
      const apple = service(fetchMock);
      await apple.verifyIdToken(idToken(), NONCE);

      const now = Date.now();
      // Past the cache's lifetime, so the next call refetches — and fails.
      const clock = jest
        .spyOn(Date, 'now')
        .mockReturnValue(now + 7 * 60 * 60 * 1000);
      try {
        await expect(
          apple.verifyIdToken(
            idToken({ exp: Math.floor((now + 8 * 60 * 60 * 1000) / 1000) }),
            NONCE,
          ),
        ).resolves.toMatchObject({ sub: '001234.abcdef' });
      } finally {
        clock.mockRestore();
      }
    });
  });
});

describe('the Apple state cookie', () => {
  it('is SameSite=None, Secure and __Host- prefixed', () => {
    expect(appleStateCookieName()).toBe('__Host-wafflebase_apple_state');
    expect(appleStateCookieOptions()).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: '/',
    });
    expect(appleStateCookieOptions()).not.toHaveProperty('domain');
  });

  it('derives a nonce per secret, distinct from the state hash', () => {
    expect(appleNonceFor('a')).toBe(appleNonceFor('a'));
    expect(appleNonceFor('a')).not.toBe(appleNonceFor('b'));
    expect(appleNonceFor('a')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('appleDisplayName', () => {
  it('uses the name Apple posts on the first authorization', () => {
    expect(
      appleDisplayName(
        JSON.stringify({ name: { firstName: 'Ada', lastName: 'Lovelace' } }),
        'x@privaterelay.appleid.com',
      ),
    ).toBe('Ada Lovelace');
  });

  it('falls back to the email local part', () => {
    for (const raw of [
      undefined,
      '',
      'not json',
      '{"name":{"firstName":42}}',
      JSON.stringify({ name: { firstName: '  ', lastName: '' } }),
      ['{"name":{"firstName":"Ada"}}'],
    ]) {
      expect(appleDisplayName(raw, 'ada@example.com')).toBe('ada');
    }
  });

  it('bounds the name', () => {
    const long = 'a'.repeat(500);
    expect(
      appleDisplayName(
        JSON.stringify({ name: { firstName: long } }),
        'x@example.com',
      ),
    ).toHaveLength(100);
  });
});
