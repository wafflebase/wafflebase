import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign as signBytes,
  type KeyObject,
} from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

type Claims = Record<string, unknown>;

/** What the next sign-in at the provider returns. */
export interface FakeSignIn {
  /** Claims beside the protocol's own, e.g. `sub` and `email`. */
  claims: Claims;
  /** Overwrites any claim just before signing; `undefined` drops one. */
  tamper?: Claims;
  /** Sign with a key the provider does not publish. */
  wrongKey?: boolean;
  /** Served by the userinfo endpoint. */
  userinfo?: Claims;
}

/**
 * A minimal OpenID Connect provider on a loopback port: discovery, JWKS,
 * token and userinfo. It checks what a real one would (client secret,
 * redirect URI, PKCE), so a login that skips one of those fails here too.
 */
export class FakeOidcProvider {
  readonly clientId = 'wafflebase-test';
  readonly clientSecret = 'fake-provider-secret';
  /** Answer 503 to everything, as an outage would. */
  down = false;
  discoveries = 0;

  private server!: Server;
  private readonly key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  private readonly otherKey = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  private readonly codes = new Map<string, { url: URL; signIn: FakeSignIn }>();
  private readonly accessTokens = new Map<string, FakeSignIn>();

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.handle(req).then(({ status, body }) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((done) => this.server.listen(0, '127.0.0.1', done));
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((done) => this.server.close(done));
  }

  get issuer(): string {
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  /** Point the server under test at this provider. */
  configure(env: NodeJS.ProcessEnv, callbackUrl: string): void {
    env.OIDC_ISSUER = this.issuer;
    env.OIDC_CLIENT_ID = this.clientId;
    env.OIDC_CLIENT_SECRET = this.clientSecret;
    env.OIDC_CALLBACK_URL = callbackUrl;
  }

  /**
   * The person signs in on the page `authorizationUrl` opened. Returns the
   * query the provider sends their browser back with.
   */
  signIn(authorizationUrl: string, signIn: FakeSignIn): string {
    const url = new URL(authorizationUrl);
    const code = randomUUID();
    this.codes.set(code, { url, signIn });
    return `?${new URLSearchParams({
      code,
      state: url.searchParams.get('state')!,
    })}`;
  }

  private async handle(
    req: IncomingMessage,
  ): Promise<{ status: number; body: unknown }> {
    let raw = '';
    for await (const chunk of req) raw += String(chunk);
    if (this.down) return { status: 503, body: {} };
    switch (req.url) {
      case '/.well-known/openid-configuration':
        this.discoveries += 1;
        return {
          status: 200,
          body: {
            issuer: this.issuer,
            authorization_endpoint: `${this.issuer}/authorize`,
            token_endpoint: `${this.issuer}/token`,
            userinfo_endpoint: `${this.issuer}/userinfo`,
            jwks_uri: `${this.issuer}/jwks`,
            response_types_supported: ['code'],
            subject_types_supported: ['public'],
            id_token_signing_alg_values_supported: ['RS256'],
          },
        };
      case '/jwks':
        return {
          status: 200,
          body: {
            keys: [
              {
                ...this.key.publicKey.export({ format: 'jwk' }),
                kid: 'k1',
                alg: 'RS256',
                use: 'sig',
              },
            ],
          },
        };
      case '/token':
        return this.token(new URLSearchParams(raw), req.headers.authorization);
      case '/userinfo': {
        const token = req.headers.authorization?.replace(/^Bearer /i, '');
        const signIn = this.accessTokens.get(token ?? '');
        return signIn?.userinfo
          ? {
              status: 200,
              body: { sub: signIn.claims.sub, ...signIn.userinfo },
            }
          : { status: 401, body: {} };
      }
      default:
        return { status: 404, body: {} };
    }
  }

  private token(form: URLSearchParams, authorization?: string) {
    const invalid = (error: string) => ({ status: 400, body: { error } });
    const basic = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString(
      'base64',
    );
    if (
      decodeURIComponent(
        Buffer.from(
          (authorization ?? '').replace(/^Basic /, ''),
          'base64',
        ).toString(),
      ) !== Buffer.from(basic, 'base64').toString()
    ) {
      return invalid('invalid_client');
    }
    const issued = this.codes.get(form.get('code') ?? '');
    this.codes.delete(form.get('code') ?? '');
    if (!issued) return invalid('invalid_grant');
    const asked = issued.url.searchParams;
    const challenge = createHash('sha256')
      .update(form.get('code_verifier') ?? '')
      .digest('base64url');
    if (
      asked.get('code_challenge_method') !== 'S256' ||
      asked.get('code_challenge') !== challenge ||
      asked.get('redirect_uri') !== form.get('redirect_uri')
    ) {
      return invalid('invalid_grant');
    }

    const { signIn } = issued;
    const now = Math.floor(Date.now() / 1000);
    const accessToken = randomUUID();
    this.accessTokens.set(accessToken, signIn);
    return {
      status: 200,
      body: {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: 300,
        id_token: this.jwt(
          {
            iss: this.issuer,
            aud: this.clientId,
            iat: now,
            exp: now + 300,
            nonce: asked.get('nonce'),
            ...signIn.claims,
            ...signIn.tamper,
          },
          signIn.wrongKey ? this.otherKey.privateKey : this.key.privateKey,
        ),
      },
    };
  }

  private jwt(claims: Claims, key: KeyObject): string {
    const part = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    const body = `${part({ alg: 'RS256', kid: 'k1' })}.${part(claims)}`;
    const signature = signBytes('sha256', Buffer.from(body), key);
    return `${body}.${signature.toString('base64url')}`;
  }
}
