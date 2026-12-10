import { generateKeyPairSync, verify } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type * as http2 from 'node:http2';
import {
  ApnsClient,
  PROVIDER_TOKEN_TTL_MS,
  apnsConfigFromEnv,
  type ApnsConfig,
  type ApnsPayload,
} from './apns.client';

const { privateKey, publicKey } = generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
});
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

const ENV = {
  APNS_KEY_ID: 'KEY1234567',
  APNS_TEAM_ID: 'WRGGVTC2RN',
  APNS_PRIVATE_KEY: PEM,
};

const TOKEN = 'ab'.repeat(32);
const PAYLOAD: ApnsPayload = {
  aps: { alert: { title: 't', body: 'b' }, sound: 'default' },
  path: '/d/doc-1',
};

function config(): ApnsConfig {
  const result = apnsConfigFromEnv(ENV);
  if (!result.config) throw new Error('test config did not parse');
  return result.config;
}

/** What one fake request saw and how it answers. */
interface Exchange {
  headers: http2.OutgoingHttpHeaders;
  body: string;
}

/**
 * A stand-in for an `http2` client session: every request answers with the
 * next queued response, and the headers and body it was sent are recorded.
 */
class FakeSession extends EventEmitter {
  closed = false;
  destroyed = false;
  readonly exchanges: Exchange[] = [];
  readonly responses: Array<{ status: number; body?: unknown }> = [];

  request(headers: http2.OutgoingHttpHeaders) {
    const stream = new EventEmitter() as EventEmitter & Record<string, unknown>;
    const answer = this.responses.shift() ?? { status: 200 };
    stream.setEncoding = () => stream;
    stream.setTimeout = () => stream;
    stream.close = () => undefined;
    stream.end = (body: string) => {
      this.exchanges.push({ headers, body });
      setImmediate(() => {
        stream.emit('response', { ':status': answer.status });
        if (answer.body !== undefined) {
          stream.emit('data', JSON.stringify(answer.body));
        }
        stream.emit('end');
      });
    };
    return stream;
  }

  unref() {}

  close() {
    this.closed = true;
  }
}

describe('apnsConfigFromEnv', () => {
  it('is disabled and names what is missing when unset', () => {
    expect(apnsConfigFromEnv({})).toEqual({
      config: null,
      missing: ['APNS_KEY_ID', 'APNS_TEAM_ID', 'APNS_PRIVATE_KEY'],
    });
    expect(apnsConfigFromEnv({ ...ENV, APNS_TEAM_ID: ' ' })).toEqual({
      config: null,
      missing: ['APNS_TEAM_ID'],
    });
  });

  it('defaults the topic to the iOS bundle ID', () => {
    expect(config().topic).toBe('io.wafflebase.app');
    const custom = apnsConfigFromEnv({ ...ENV, APNS_TOPIC: 'com.example' });
    expect(custom.config?.topic).toBe('com.example');
  });

  it('accepts a key pasted with literal \\n sequences', () => {
    const oneLine = PEM.trim().replace(/\n/g, '\\n');
    expect(
      apnsConfigFromEnv({ ...ENV, APNS_PRIVATE_KEY: oneLine }).config,
    ).not.toBeNull();
  });

  it('refuses a key that does not parse, or is not EC', () => {
    const garbage = apnsConfigFromEnv({
      ...ENV,
      APNS_PRIVATE_KEY: 'not a key',
    });
    expect(garbage.config).toBeNull();
    expect('invalid' in garbage && garbage.invalid).toMatch(/does not parse/);
    const rsa = generateKeyPairSync('rsa', {
      modulusLength: 2048,
    }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    expect(apnsConfigFromEnv({ ...ENV, APNS_PRIVATE_KEY: rsa })).toEqual({
      config: null,
      invalid: 'APNS_PRIVATE_KEY is not an EC (P-256) key',
    });
  });
});

describe('ApnsClient over a real HTTP/2 connection', () => {
  // The fake session below proves what is sent; this proves the request and
  // response plumbing works against Node's own http2 stack (cleartext here,
  // TLS against Apple).
  let server: http2.Http2Server;
  let port: number;
  const seen: Array<{ headers: http2.IncomingHttpHeaders; body: string }> = [];

  beforeAll(async () => {
    const { createServer } = await import('node:http2');
    server = createServer();
    server.on('stream', (stream, headers) => {
      let body = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => (body += chunk));
      stream.on('end', () => {
        seen.push({ headers, body });
        const dead = String(headers[':path']).endsWith('dead');
        stream.respond({ ':status': dead ? 410 : 200 });
        stream.end(
          dead ? JSON.stringify({ reason: 'Unregistered', timestamp: 5 }) : '',
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    port = (server.address() as { port: number }).port;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('delivers, and reads a refusal back', async () => {
    const { connect } = await import('node:http2');
    const client = new ApnsClient(config(), () =>
      connect(`http://127.0.0.1:${port}`),
    );

    await expect(
      client.send({
        token: TOKEN,
        environment: 'production',
        payload: PAYLOAD,
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      client.send({
        token: 'dead',
        environment: 'production',
        payload: PAYLOAD,
      }),
    ).resolves.toMatchObject({
      ok: false,
      status: 410,
      unregistered: true,
      unregisteredAt: 5,
    });
    client.close();

    expect(seen[0].headers['apns-push-type']).toBe('alert');
    expect(JSON.parse(seen[0].body)).toEqual(PAYLOAD);
  });
});

describe('ApnsClient', () => {
  let session: FakeSession;
  let connect: jest.Mock;
  let now: number;
  let client: ApnsClient;

  beforeEach(() => {
    session = new FakeSession();
    connect = jest.fn(() => session as unknown as http2.ClientHttp2Session);
    now = Date.UTC(2026, 11, 2, 9, 0, 0);
    client = new ApnsClient(config(), connect, () => now);
  });

  function decode(part: string): Record<string, unknown> {
    return JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<
      string,
      unknown
    >;
  }

  it('signs an ES256 provider token APNs can verify', () => {
    const [header, claims, signature] = client.providerToken().split('.');

    expect(decode(header)).toEqual({ alg: 'ES256', kid: 'KEY1234567' });
    expect(decode(claims)).toEqual({
      iss: 'WRGGVTC2RN',
      iat: Math.floor(now / 1000),
    });
    // JOSE's raw r||s: 64 bytes for P-256, not a DER sequence.
    const raw = Buffer.from(signature, 'base64url');
    expect(raw).toHaveLength(64);
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        { key: publicKey, dsaEncoding: 'ieee-p1363' },
        raw,
      ),
    ).toBe(true);
  });

  it('reuses the provider token for 50 minutes, then mints a new one', () => {
    const first = client.providerToken();
    now += PROVIDER_TOKEN_TTL_MS - 1;
    expect(client.providerToken()).toBe(first);
    now += 1;
    expect(client.providerToken()).not.toBe(first);
  });

  it('posts the payload with the APNs headers', async () => {
    const result = await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
      collapseId: 'webhook:wh-1',
    });

    expect(result).toEqual({ ok: true });
    expect(connect).toHaveBeenCalledWith('https://api.push.apple.com');
    const [{ headers, body }] = session.exchanges;
    expect(headers).toMatchObject({
      ':method': 'POST',
      ':path': `/3/device/${TOKEN}`,
      authorization: `bearer ${client.providerToken()}`,
      'apns-topic': 'io.wafflebase.app',
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-collapse-id': 'webhook:wh-1',
    });
    expect(JSON.parse(body)).toEqual(PAYLOAD);
  });

  it('sends a sandbox token to the sandbox host', async () => {
    await client.send({
      token: TOKEN,
      environment: 'sandbox',
      payload: PAYLOAD,
    });

    expect(connect).toHaveBeenCalledWith('https://api.sandbox.push.apple.com');
    expect(session.exchanges[0].headers['apns-collapse-id']).toBeUndefined();
  });

  it('keeps one connection per host across pushes', async () => {
    await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
    });
    await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
    });
    expect(connect).toHaveBeenCalledTimes(1);

    // A connection that went away is replaced on the next push.
    session.emit('close');
    await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
    });
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it('shortens a collapse id above 64 bytes to a stable key', async () => {
    const long = `template:${'x'.repeat(80)}`;
    await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
      collapseId: long,
    });
    await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
      collapseId: long,
    });
    const [a, b] = session.exchanges.map(
      (e) => e.headers['apns-collapse-id'] as string,
    );
    expect(Buffer.byteLength(a)).toBeLessThanOrEqual(64);
    expect(a).toBe(b);
  });

  it('reports a 410 as unregistered, with when it happened', async () => {
    session.responses.push({
      status: 410,
      body: { reason: 'Unregistered', timestamp: 1_700_000_000_000 },
    });

    const result = await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
    });

    expect(result).toEqual({
      ok: false,
      status: 410,
      reason: 'Unregistered',
      unregistered: true,
      unregisteredAt: 1_700_000_000_000,
    });
  });

  it('reports BadDeviceToken as unregistered', async () => {
    session.responses.push({ status: 400, body: { reason: 'BadDeviceToken' } });

    const result = await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
    });

    expect(result).toMatchObject({ ok: false, unregistered: true });
  });

  it('does not call any other refusal unregistered', async () => {
    session.responses.push({
      status: 400,
      body: { reason: 'PayloadTooLarge' },
    });

    const result = await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
    });

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      reason: 'PayloadTooLarge',
      unregistered: false,
    });
  });

  it('drops a provider token APNs calls expired', async () => {
    const first = client.providerToken();
    session.responses.push({
      status: 403,
      body: { reason: 'ExpiredProviderToken' },
    });

    await client.send({
      token: TOKEN,
      environment: 'production',
      payload: PAYLOAD,
    });

    now += 1000;
    expect(client.providerToken()).not.toBe(first);
  });
});
