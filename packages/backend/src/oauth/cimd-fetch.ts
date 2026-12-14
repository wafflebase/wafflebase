import * as https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { assertSafeUrl, SafeOutboundError } from '../common/safe-outbound';

/** Limits on fetching a Client ID Metadata Document (remote-mcp.md). */
export const CIMD_FETCH_TIMEOUT_MS = 5_000;
export const CIMD_MAX_BYTES = 64 * 1024;

export class CimdFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CimdFetchError';
  }
}

/**
 * A `lookup` that re-resolves through the SSRF guard at connect time, so
 * the socket dials an address that passed the check — a name that answers
 * public first and private a moment later (DNS rebinding) is refused.
 */
function guardedLookup(url: string): LookupFunction {
  return (_hostname, options, callback) => {
    assertSafeUrl(url, { allowedCidrs: [], allowHttp: false }).then(
      ({ addresses }) => {
        const entries = addresses.map((address) => ({
          address,
          family: isIP(address),
        }));
        const wanted = options.family
          ? entries.filter((e) => e.family === options.family)
          : entries;
        if (wanted.length === 0) {
          callback(new CimdFetchError('host could not be resolved'), '', 0);
        } else if (options.all) {
          (callback as unknown as (e: null, a: typeof wanted) => void)(
            null,
            wanted,
          );
        } else {
          callback(null, wanted[0].address, wanted[0].family);
        }
      },
      (err: Error) => callback(err, '', 0),
    );
  };
}

/**
 * GETs a client metadata document over the SSRF guard: https only, every
 * resolved address must be public (private, loopback, link-local and ULA
 * ranges are refused by `assertSafeUrl`), no redirects, a 5 s deadline over
 * the whole exchange and a 64 KB body cap. Resolves the parsed JSON.
 */
export async function fetchClientMetadataDocument(
  url: string,
): Promise<unknown> {
  try {
    await assertSafeUrl(url, { allowedCidrs: [], allowHttp: false });
  } catch (err) {
    throw new CimdFetchError(
      err instanceof SafeOutboundError ? err.message : 'URL refused',
    );
  }
  const parsed = new URL(url);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');

  return new Promise<unknown>((resolve, reject) => {
    let settled = false;
    const finish = (err: Error | null, value?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        req.destroy();
        reject(
          err instanceof CimdFetchError ? err : new CimdFetchError(err.message),
        );
      } else {
        resolve(value);
      }
    };
    const timer = setTimeout(
      () => finish(new CimdFetchError('metadata document fetch timed out')),
      CIMD_FETCH_TIMEOUT_MS,
    );

    const req = https.request(
      {
        protocol: 'https:',
        hostname: host,
        port: parsed.port || undefined,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: { accept: 'application/json' },
        agent: false,
        lookup: guardedLookup(url),
        ...(isIP(host) ? {} : { servername: host }),
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          finish(
            new CimdFetchError(
              `metadata document answered HTTP ${res.statusCode ?? 0}`,
            ),
          );
          return;
        }
        const chunks: Buffer[] = [];
        let received = 0;
        res.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received > CIMD_MAX_BYTES) {
            res.destroy();
            finish(new CimdFetchError('metadata document is too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            finish(new CimdFetchError('metadata document is not JSON'));
          }
        });
        res.on('error', (err) => finish(err));
      },
    );
    req.on('error', (err) => finish(err));
    req.end();
  });
}
