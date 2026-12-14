/**
 * Redirect URI rules of the authorization server.
 *
 * Matching is exact string comparison (OAuth 2.1 § 4.1.1), with one
 * exception from RFC 8252 § 7.3: a native app listening on a loopback
 * interface picks its port at run time, so for `http://127.0.0.1`,
 * `http://[::1]` and `http://localhost` the port is ignored and everything
 * else must still match.
 */

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

function parse(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** An `http` redirect to a loopback interface (RFC 8252 § 7.3). */
export function isLoopbackRedirect(raw: string): boolean {
  const url = parse(raw);
  return !!url && url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
}

/** `url` without its port, for loopback comparison. */
function withoutPort(url: URL): string {
  const copy = new URL(url.href);
  copy.port = '';
  return copy.href;
}

/** Whether `requested` matches one of the client's registered URIs. */
export function redirectUriMatches(
  registered: readonly string[],
  requested: string,
): boolean {
  if (registered.includes(requested)) return true;
  if (!isLoopbackRedirect(requested)) return false;
  const req = parse(requested)!;
  const reqKey = withoutPort(req);
  return registered.some((r) => {
    if (!isLoopbackRedirect(r)) return false;
    return withoutPort(parse(r)!) === reqKey;
  });
}

/**
 * Whether `raw` is acceptable as a registered redirect URI: an absolute
 * `https` URL, or an `http` loopback URL. No fragment, no credentials.
 */
export function isAcceptableRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 2000) return false;
  const url = parse(raw);
  if (!url) return false;
  if (url.hash || raw.includes('#')) return false;
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return !!url.hostname;
  return isLoopbackRedirect(raw);
}

/** Host shown on the consent page ("muse.ai"). */
export function redirectHost(raw: string): string {
  return parse(raw)?.hostname ?? raw;
}
