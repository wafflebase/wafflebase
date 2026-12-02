import { KeyObject, createHash, createPrivateKey, sign } from 'node:crypto';
import * as http2 from 'node:http2';

/** Which APNs host a device token belongs to. */
export type ApnsEnvironment = 'sandbox' | 'production';

export const APNS_HOSTS: Record<ApnsEnvironment, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};

/** The iOS bundle ID the pushes are addressed to, unless APNS_TOPIC says. */
export const DEFAULT_APNS_TOPIC = 'io.wafflebase.app';

/**
 * How long one provider token is reused. Apple refuses a token older than an
 * hour (`ExpiredProviderToken`) and throttles one refreshed more often than
 * every 20 minutes (`TooManyProviderTokenUpdates`), so 50 minutes sits inside
 * both bounds with room for clock skew.
 */
export const PROVIDER_TOKEN_TTL_MS = 50 * 60 * 1000;

/** A request APNs has not answered by then is abandoned, not awaited. */
const REQUEST_TIMEOUT_MS = 10_000;

/** APNs refuses a larger `apns-collapse-id`. */
const MAX_COLLAPSE_ID_BYTES = 64;

export const APNS_ENV_VARS = [
  'APNS_KEY_ID',
  'APNS_TEAM_ID',
  'APNS_PRIVATE_KEY',
] as const;

export interface ApnsConfig {
  keyId: string;
  teamId: string;
  privateKey: KeyObject;
  topic: string;
}

/**
 * The APNs configuration, or why there is none.
 *
 * `missing` lists the unset variables, so a half-configured install can be
 * told which; `invalid` is a key that is set but does not parse. Either way
 * the result is "push disabled" rather than a failed boot: a push is a
 * convenience on top of the in-app bell, which keeps working without it.
 */
export function apnsConfigFromEnv(
  env: Record<string, string | undefined>,
):
  | { config: ApnsConfig }
  | { config: null; missing: string[] }
  | { config: null; invalid: string } {
  const missing = APNS_ENV_VARS.filter((name) => !env[name]?.trim());
  if (missing.length > 0) return { config: null, missing };

  // A `.p8` pasted into a one-line env file arrives with literal `\n`s.
  const pem = env.APNS_PRIVATE_KEY!.trim().replace(/\\n/g, '\n');
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(pem);
  } catch (error) {
    return {
      config: null,
      invalid: `APNS_PRIVATE_KEY does not parse: ${(error as Error).message}`,
    };
  }
  if (privateKey.asymmetricKeyType !== 'ec') {
    return {
      config: null,
      invalid: 'APNS_PRIVATE_KEY is not an EC (P-256) key',
    };
  }
  return {
    config: {
      keyId: env.APNS_KEY_ID!.trim(),
      teamId: env.APNS_TEAM_ID!.trim(),
      privateKey,
      topic: env.APNS_TOPIC?.trim() || DEFAULT_APNS_TOPIC,
    },
  };
}

/** What a push carries. Built by `buildPushMessage`. */
export interface ApnsPayload {
  aps: {
    alert: { title: string; body: string };
    sound: 'default';
    'thread-id'?: string;
  };
  /** The frontend route the tap opens, always starting with `/`. */
  path: string;
}

export interface ApnsRequest {
  token: string;
  environment: ApnsEnvironment;
  payload: ApnsPayload;
  /** Replaces an earlier, still-undelivered or still-shown push with it. */
  collapseId?: string | null;
}

export type ApnsResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      reason: string | null;
      /**
       * The token will never work again: APNs said so (410 `Unregistered`,
       * or 400 `BadDeviceToken`), and the device row should go.
       */
      unregistered: boolean;
      /** For a 410, when APNs learned the token was dead (ms since epoch). */
      unregisteredAt: number | null;
    };

/** The part of `http2.connect` this client uses; replaced in tests. */
export type Http2Connect = (authority: string) => http2.ClientHttp2Session;

/**
 * APNs over HTTP/2 with token-based (`.p8`) authentication, using nothing
 * but Node's `http2` and `crypto`.
 *
 * One session per host, opened on first use and reopened after it closes:
 * APNs wants long-lived connections, and a fresh TLS handshake per push is
 * what it rate-limits. The provider JWT is minted once per
 * `PROVIDER_TOKEN_TTL_MS` and dropped early when APNs calls it expired or
 * invalid.
 */
export class ApnsClient {
  private readonly sessions = new Map<string, http2.ClientHttp2Session>();
  private cachedToken: { value: string; mintedAt: number } | null = null;

  constructor(
    private readonly config: ApnsConfig,
    private readonly connect: Http2Connect = (authority) =>
      http2.connect(authority),
    private readonly now: () => number = Date.now,
  ) {}

  get topic(): string {
    return this.config.topic;
  }

  /**
   * The ES256 provider token: `{ alg, kid }` over `{ iss: teamId, iat }`,
   * signed with the `.p8` key. JOSE wants the raw `r || s` signature, not
   * DER, hence `ieee-p1363`.
   */
  providerToken(): string {
    const now = this.now();
    if (
      this.cachedToken &&
      now - this.cachedToken.mintedAt < PROVIDER_TOKEN_TTL_MS
    ) {
      return this.cachedToken.value;
    }
    const header = base64url(
      JSON.stringify({ alg: 'ES256', kid: this.config.keyId }),
    );
    const claims = base64url(
      JSON.stringify({ iss: this.config.teamId, iat: Math.floor(now / 1000) }),
    );
    const signingInput = `${header}.${claims}`;
    const signature = sign('sha256', Buffer.from(signingInput), {
      key: this.config.privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    const value = `${signingInput}.${base64url(signature)}`;
    this.cachedToken = { value, mintedAt: now };
    return value;
  }

  async send(request: ApnsRequest): Promise<ApnsResult> {
    const session = this.session(APNS_HOSTS[request.environment]);
    const headers: http2.OutgoingHttpHeaders = {
      ':method': 'POST',
      ':path': `/3/device/${request.token}`,
      authorization: `bearer ${this.providerToken()}`,
      'apns-topic': this.config.topic,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json',
    };
    const collapseId = request.collapseId
      ? fitCollapseId(request.collapseId)
      : null;
    if (collapseId) headers['apns-collapse-id'] = collapseId;

    const { status, body } = await exchange(
      session,
      headers,
      JSON.stringify(request.payload),
    );
    if (status === 200) return { ok: true };

    let reason: string | null = null;
    let timestamp: number | null = null;
    try {
      const parsed = JSON.parse(body) as {
        reason?: unknown;
        timestamp?: unknown;
      };
      if (typeof parsed.reason === 'string') reason = parsed.reason;
      if (typeof parsed.timestamp === 'number') timestamp = parsed.timestamp;
    } catch {
      // APNs answers errors in JSON; anything else keeps a null reason.
    }

    if (
      reason === 'ExpiredProviderToken' ||
      reason === 'InvalidProviderToken'
    ) {
      // Mint a fresh one for the next push rather than repeating the refusal
      // for the rest of the cache window.
      this.cachedToken = null;
    }
    const unregistered =
      status === 410 ||
      reason === 'Unregistered' ||
      reason === 'BadDeviceToken';
    return {
      ok: false,
      status,
      reason,
      unregistered,
      unregisteredAt: status === 410 ? timestamp : null,
    };
  }

  close(): void {
    for (const session of this.sessions.values()) session.close();
    this.sessions.clear();
  }

  private session(authority: string): http2.ClientHttp2Session {
    const existing = this.sessions.get(authority);
    if (existing && !existing.closed && !existing.destroyed) return existing;

    const session = this.connect(authority);
    const forget = () => {
      if (this.sessions.get(authority) === session) {
        this.sessions.delete(authority);
      }
    };
    // A dropped connection only costs the next push a reconnect; an
    // unhandled 'error' would take the process down instead.
    session.on('error', forget);
    session.on('goaway', forget);
    session.on('close', forget);
    // An idle push connection must not keep the process alive on shutdown.
    session.unref();
    this.sessions.set(authority, session);
    return session;
  }
}

/** One request/response on a session, the body collected as text. */
function exchange(
  session: http2.ClientHttp2Session,
  headers: http2.OutgoingHttpHeaders,
  body: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const stream = session.request(headers);
    let status = 0;
    let text = '';
    stream.setEncoding('utf8');
    stream.setTimeout(REQUEST_TIMEOUT_MS, () => {
      stream.close(http2.constants.NGHTTP2_CANCEL);
      reject(new Error('APNs request timed out'));
    });
    stream.on('response', (responseHeaders) => {
      status = Number(responseHeaders[':status']);
    });
    stream.on('data', (chunk: string) => {
      text += chunk;
    });
    stream.on('end', () => resolve({ status, body: text }));
    stream.on('error', reject);
    stream.end(body);
  });
}

/**
 * APNs caps `apns-collapse-id` at 64 bytes. The ids built here fit, but one
 * that does not is shortened in a way that keeps it a stable key.
 */
function fitCollapseId(id: string): string {
  if (Buffer.byteLength(id) <= MAX_COLLAPSE_ID_BYTES) return id;
  // `sha256` base64url is 43 characters: stable and always short enough.
  return createHash('sha256').update(id).digest('base64url');
}

function base64url(input: string | Buffer): string {
  return (typeof input === 'string' ? Buffer.from(input) : input).toString(
    'base64url',
  );
}
