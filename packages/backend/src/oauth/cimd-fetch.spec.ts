import { promises as dnsPromises } from 'node:dns';
import { EventEmitter } from 'node:events';
import {
  CIMD_FETCH_TIMEOUT_MS,
  CIMD_MAX_BYTES,
  CimdFetchError,
  fetchClientMetadataDocument,
} from './cimd-fetch';

/** The SSRF guard in front of CIMD fetches. No request leaves the box. */
describe('fetchClientMetadataDocument SSRF guard', () => {
  let lookup: jest.SpyInstance;

  beforeEach(() => {
    lookup = jest.spyOn(dnsPromises, 'lookup');
  });

  afterEach(() => {
    lookup.mockRestore();
  });

  function resolvesTo(...addresses: string[]) {
    lookup.mockResolvedValue(
      addresses.map((address) => ({
        address,
        family: address.includes(':') ? 6 : 4,
      })) as never,
    );
  }

  it('refuses plain http', async () => {
    await expect(
      fetchClientMetadataDocument('http://client.example/meta.json'),
    ).rejects.toBeInstanceOf(CimdFetchError);
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    'https://127.0.0.1/meta.json',
    'https://10.1.2.3/meta.json',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/meta.json',
    'https://[fd00::1]/meta.json',
  ])('refuses the private literal %s', async (url) => {
    await expect(fetchClientMetadataDocument(url)).rejects.toThrow(
      /private address/,
    );
  });

  it.each([
    ['loopback', '127.0.0.1'],
    ['RFC 1918', '192.168.1.10'],
    ['link-local', '169.254.169.254'],
    ['unique local', 'fd12:3456::1'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'],
  ])('refuses a name resolving to %s', async (_label, address) => {
    resolvesTo(address);
    await expect(
      fetchClientMetadataDocument('https://client.example/meta.json'),
    ).rejects.toThrow(/private address/);
  });

  it('refuses when any one of several addresses is private', async () => {
    resolvesTo('93.184.216.34', '10.0.0.1');
    await expect(
      fetchClientMetadataDocument('https://client.example/meta.json'),
    ).rejects.toThrow(/private address/);
  });

  it('refuses names blocked outright', async () => {
    resolvesTo('93.184.216.34');
    await expect(
      fetchClientMetadataDocument('https://metadata.google.internal/x'),
    ).rejects.toThrow(/private address/);
  });

  it('reports an unresolvable host', async () => {
    lookup.mockRejectedValue(new Error('ENOTFOUND'));
    await expect(
      fetchClientMetadataDocument('https://nowhere.example/meta.json'),
    ).rejects.toThrow(/could not be resolved/);
  });
});

/**
 * The request path once the guard lets a URL through. `https.request` is
 * replaced by a fake that answers from memory, but it still calls the
 * `lookup` option the real socket would use, so the connect-time guard
 * (DNS rebinding) runs too.
 */
describe('fetchClientMetadataDocument request path', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const https = require('node:https') as typeof import('node:https');
  let lookup: jest.SpyInstance;
  let request: jest.SpyInstance;

  type Answer = { status?: number; chunks?: Buffer[]; hang?: boolean };

  function answer({ status = 200, chunks = [], hang = false }: Answer) {
    request.mockImplementation(
      (options: { lookup: LookupLike }, onResponse: (res: unknown) => void) => {
        const req = new EventEmitter() as EventEmitter & {
          end: () => void;
          destroy: () => void;
        };
        req.destroy = jest.fn();
        req.end = () => {
          options.lookup('client.example', {}, (err: Error | null) => {
            if (err) {
              req.emit('error', err);
              return;
            }
            if (hang) return;
            const res = new EventEmitter() as EventEmitter & {
              statusCode: number;
              resume: () => void;
              destroy: () => void;
            };
            res.statusCode = status;
            res.resume = jest.fn();
            res.destroy = jest.fn();
            onResponse(res);
            for (const chunk of chunks) res.emit('data', chunk);
            res.emit('end');
          });
        };
        return req;
      },
    );
  }

  type LookupLike = (
    host: string,
    options: object,
    callback: (err: Error | null) => void,
  ) => void;

  beforeEach(() => {
    lookup = jest.spyOn(dnsPromises, 'lookup');
    lookup.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
    ] as never);
    request = jest.spyOn(https, 'request');
  });

  afterEach(() => {
    lookup.mockRestore();
    request.mockRestore();
    jest.useRealTimers();
  });

  it('resolves the parsed document for a public host', async () => {
    answer({ chunks: [Buffer.from('{"client_id":'), Buffer.from('"x"}')] });
    await expect(
      fetchClientMetadataDocument('https://client.example/meta.json'),
    ).resolves.toEqual({ client_id: 'x' });
    const [options] = request.mock.calls[0] as [Record<string, unknown>];
    expect(options).toMatchObject({
      hostname: 'client.example',
      path: '/meta.json',
      method: 'GET',
      servername: 'client.example',
    });
  });

  it('refuses a name that turns private between the check and the connect', async () => {
    lookup
      .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }] as never)
      .mockResolvedValueOnce([{ address: '10.0.0.7', family: 4 }] as never);
    answer({ chunks: [Buffer.from('{}')] });
    await expect(
      fetchClientMetadataDocument('https://client.example/meta.json'),
    ).rejects.toThrow(/private address/);
  });

  it('refuses a body over the 64 KB cap', async () => {
    answer({ chunks: [Buffer.alloc(CIMD_MAX_BYTES + 1, 0x20)] });
    await expect(
      fetchClientMetadataDocument('https://client.example/meta.json'),
    ).rejects.toThrow(/too large/);
  });

  it('refuses a non-200 answer', async () => {
    answer({ status: 302 });
    await expect(
      fetchClientMetadataDocument('https://client.example/meta.json'),
    ).rejects.toThrow(/HTTP 302/);
  });

  it('refuses a body that is not JSON', async () => {
    answer({ chunks: [Buffer.from('<html>')] });
    await expect(
      fetchClientMetadataDocument('https://client.example/meta.json'),
    ).rejects.toThrow(/not JSON/);
  });

  it('gives up after the deadline', async () => {
    jest.useFakeTimers();
    answer({ hang: true });
    const pending = fetchClientMetadataDocument(
      'https://client.example/meta.json',
    );
    const settled = expect(pending).rejects.toThrow(/timed out/);
    await jest.advanceTimersByTimeAsync(CIMD_FETCH_TIMEOUT_MS + 1);
    await settled;
  });
});
