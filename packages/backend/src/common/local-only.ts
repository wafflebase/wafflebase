/**
 * Hosts that mean "this machine". `URL.hostname` keeps the brackets of an
 * IPv6 literal, so `[::1]` is listed as such.
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Throws unless `url` points at this machine. For dev-only tools that write
 * (the App Store demo seed, `scripts/seed-appstore-demo.ts`): a production
 * URL left in the environment must fail before the first write, not after.
 */
export function assertLocalUrl(name: string, url: string | undefined): void {
  if (!url) throw new Error(`${name} is not set`);
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error(`${name} is not a URL; refusing to run`);
  }
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `${name} points at ${host}, not this machine; this tool only runs ` +
        'against a local dev stack.',
    );
  }
}
