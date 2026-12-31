import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Event } from '@sentry/nestjs';

jest.mock('@sentry/nestjs', () => ({ init: jest.fn() }));

const SENTRY_KEYS = [
  'SENTRY_DSN',
  'SENTRY_ENVIRONMENT',
  'SENTRY_RELEASE',
  'SENTRY_TRACES_SAMPLE_RATE',
] as const;

type InitOptions = {
  dsn?: string;
  environment?: string;
  release?: string;
  tracesSampleRate?: number;
  sendDefaultPii?: boolean;
  beforeSend?: (event: Event) => Event | null;
  beforeSendTransaction?: (event: Event) => Event | null;
};

/**
 * `instrument.ts` does its work as a module side effect — that is the whole
 * point of it, since `main.ts` imports it for the effect before anything else
 * loads. So it is exercised by re-importing it under a given environment,
 * which needs the module registry reset each time.
 *
 * Returns the options `Sentry.init` was called with, or `undefined` when it
 * was never called at all.
 */
async function loadWith(
  env: Record<string, string | undefined>,
): Promise<InitOptions | undefined> {
  jest.resetModules();
  for (const key of SENTRY_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  const Sentry = (await import('@sentry/nestjs')) as unknown as {
    init: jest.Mock<void, [InitOptions]>;
  };
  Sentry.init.mockClear();
  await import('./instrument');
  return Sentry.init.mock.calls[0]?.[0];
}

const DSN = 'https://key@o1.ingest.us.sentry.io/1';
const PACKAGE_VERSION = (
  JSON.parse(readFileSync(join(__dirname, '../package.json'), 'utf8')) as {
    version: string;
  }
).version;
const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('instrument', () => {
  /**
   * Unset must mean `init` is never CALLED. Calling it with a falsy dsn still
   * installs global handlers and patches `http`, so "off" would not be off.
   */
  it.each([
    ['unset', undefined],
    ['empty', ''],
  ])('does not initialize when SENTRY_DSN is %s', async (_label, dsn) => {
    await expect(loadWith({ SENTRY_DSN: dsn })).resolves.toBeUndefined();
  });

  it('initializes with the DSN and never enables PII', async () => {
    const options = await loadWith({ SENTRY_DSN: DSN });
    expect(options).toMatchObject({ dsn: DSN, sendDefaultPii: false });
  });

  /**
   * `value: ""` in a k8s manifest and a bare `SENTRY_ENVIRONMENT=` line are how
   * "unset" actually arrives. `??` would pass the empty string to the SDK.
   */
  it('treats an empty SENTRY_ENVIRONMENT as unset, falling back to NODE_ENV', async () => {
    const options = await loadWith({
      SENTRY_DSN: DSN,
      SENTRY_ENVIRONMENT: '',
      NODE_ENV: 'production',
    });
    expect(options?.environment).toBe('production');
  });

  it('prefers an explicit SENTRY_ENVIRONMENT', async () => {
    const options = await loadWith({
      SENTRY_DSN: DSN,
      SENTRY_ENVIRONMENT: 'staging',
      NODE_ENV: 'production',
    });
    expect(options?.environment).toBe('staging');
  });

  /**
   * The frontend bakes in the root package version. This package's version is
   * kept in lockstep with it, so with neither side configured both halves
   * report the same release and one deploy's events line up.
   */
  it.each([
    ['unset', undefined],
    ['empty', ''],
  ])(
    'falls back to the package version when SENTRY_RELEASE is %s',
    async (_label, value) => {
      const options = await loadWith({
        SENTRY_DSN: DSN,
        SENTRY_RELEASE: value,
      });
      expect(options?.release).toBe(PACKAGE_VERSION);
    },
  );

  it('prefers an explicit SENTRY_RELEASE', async () => {
    const options = await loadWith({
      SENTRY_DSN: DSN,
      SENTRY_RELEASE: 'abc123',
    });
    expect(options?.release).toBe('abc123');
  });

  /**
   * A typo must not become "sample everything" — that is the direction that
   * costs money.
   */
  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['out of range', '100'],
    ['negative', '-1'],
    ['not a number', 'yes please'],
  ])(
    'uses the default sample rate when the value is %s',
    async (_label, raw) => {
      const options = await loadWith({
        SENTRY_DSN: DSN,
        SENTRY_TRACES_SAMPLE_RATE: raw,
      });
      expect(options?.tracesSampleRate).toBe(0.1);
    },
  );

  it.each([
    ['0', 0],
    ['1', 1],
    ['0.25', 0.25],
  ])('honors a valid sample rate of %s', async (raw, expected) => {
    const options = await loadWith({
      SENTRY_DSN: DSN,
      SENTRY_TRACES_SAMPLE_RATE: raw,
    });
    expect(options?.tracesSampleRate).toBe(expected);
  });
});

describe('scrubEvent', () => {
  const TOKEN = 'b7cTqk2Hn0rWx9vLzA';
  let scrubEvent: (event: Event) => Event;

  beforeAll(async () => {
    jest.resetModules();
    ({ scrubEvent } = await import('./instrument'));
  });

  /**
   * `sendDefaultPii: false` leaves URLs alone, so without the hooks a 5xx on
   * a share route would hand Sentry the share token itself.
   */
  it('is installed for both errors and transactions', async () => {
    const options = await loadWith({ SENTRY_DSN: DSN });
    expect(options?.beforeSend).toBeDefined();
    expect(options?.beforeSendTransaction).toBe(options?.beforeSend);
  });

  // Ties what `init` actually received to the redaction, not just to a
  // function being present.
  it('redacts through the hook that init received', async () => {
    const options = await loadWith({ SENTRY_DSN: DSN });
    const beforeSend = options?.beforeSend as unknown as (
      event: Event,
      hint: unknown,
    ) => Event | null;
    const event = beforeSend(
      {
        request: { url: `https://api.example.com/s/${TOKEN}` },
        transaction: `GET /s/${TOKEN}`,
      },
      {},
    );
    expect(event?.request?.url).toBe('https://api.example.com/s/<redacted>');
    expect(JSON.stringify(event)).not.toContain(TOKEN);
  });

  it.each([
    [`/s/${TOKEN}`, '/s/<redacted>'],
    [`/s/${TOKEN}/image?v=3`, '/s/<redacted>/image?v=3'],
    [`/share-links/${TOKEN}/resolve`, '/share-links/<redacted>/resolve'],
    [`/invites/${TOKEN}/accept`, '/invites/<redacted>/accept'],
    [`/exports/pdf/${TOKEN}`, '/exports/pdf/<redacted>'],
    [
      `/documents/d1/file?token=${TOKEN}&x=1`,
      '/documents/d1/file?token=<redacted>&x=1',
    ],
  ])('redacts the token in the request URL of %s', (path, expected) => {
    const event = scrubEvent({
      request: {
        url: `https://api.example.com${path}`,
        query_string: path.split('?')[1],
      },
    });
    expect(event.request?.url).toBe(`https://api.example.com${expected}`);
    expect(event.request?.query_string).toBe(expected.split('?')[1]);
    expect(JSON.stringify(event)).not.toContain(TOKEN);
  });

  it('drops the request body, which the SDK attaches by default', () => {
    const event = scrubEvent({
      request: {
        url: 'https://api.example.com/mcp',
        method: 'POST',
        data: '{"values":{"applicant_name":"Hong Gildong"}}',
      },
    });
    expect(event.request).toEqual({
      url: 'https://api.example.com/mcp',
      method: 'POST',
    });
  });

  it('redacts transaction names, span data and breadcrumbs', () => {
    const event = scrubEvent({
      type: 'transaction',
      transaction: `GET /s/${TOKEN}`,
      contexts: {
        trace: {
          trace_id: 't',
          span_id: 's',
          data: {
            'http.url': `http://localhost:3000/s/${TOKEN}`,
            'http.target': `/share-links/${TOKEN}/resolve`,
            'url.query': `?token=${TOKEN}`,
            'http.method': 'GET',
          },
        },
      },
      spans: [
        {
          span_id: 's2',
          trace_id: 't',
          start_timestamp: 0,
          description: `GET /s/${TOKEN}/image`,
          data: { 'url.full': `https://api.example.com/s/${TOKEN}/image` },
        },
      ],
      breadcrumbs: [
        { category: 'http', data: { url: `/share-links/${TOKEN}/resolve` } },
      ],
    });
    expect(event.transaction).toBe('GET /s/<redacted>');
    expect(event.contexts?.trace?.data).toEqual({
      'http.url': 'http://localhost:3000/s/<redacted>',
      'http.target': '/share-links/<redacted>/resolve',
      'url.query': 'token=<redacted>',
      'http.method': 'GET',
    });
    expect(event.spans?.[0].description).toBe('GET /s/<redacted>/image');
    expect(JSON.stringify(event)).not.toContain(TOKEN);
  });

  it('leaves an ordinary URL and a parameterized route name untouched', () => {
    const original: Event = {
      transaction: 'GET /s/:token',
      request: {
        url: 'https://api.example.com/documents/d1/file?download=1',
        query_string: 'download=1',
      },
      breadcrumbs: [{ data: { url: 'https://yorkie.example.com/api' } }],
    };
    const event = scrubEvent(structuredClone(original));
    expect(event).toEqual(original);
  });
});
