import { parseCidrList } from '../../webhook/webhook-config';

/**
 * Configuration for chat link previews (docs/design/chat-link-previews.md
 * § Configuration). Kept free of Nest so parsing is testable without it.
 */

/** A message previews at most this many links; the rest stay plain links. */
export const MAX_UNFURLS_PER_MESSAGE = 3;
/** Fetches in flight at once, across every host. */
export const UNFURL_CONCURRENCY = 4;

const HOUR_MS = 60 * 60 * 1000;
/** How long an `ok` or `none` answer is reused before a refetch. */
export const UNFURL_TTL_MS = 24 * HOUR_MS;
/** How long a `failed` answer is reused before a retry. */
export const UNFURL_FAILED_TTL_MS = HOUR_MS;

export interface UnfurlConfig {
  /** `WAFFLEBASE_CHAT_UNFURL_ENABLED === 'true'`. */
  enabled: boolean;
  /** `WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP === 'true'`: permit `http://`. */
  allowHttp: boolean;
  /** Ranges the SSRF guard lets through despite being private. */
  allowedCidrs: string[];
}

type Env = Record<string, string | undefined>;

/**
 * Read the `WAFFLEBASE_CHAT_UNFURL_*` settings. Fails closed on a typo: only
 * the literal `true` enables the feature or `http://`, and a CIDR that does
 * not parse is dropped (`parseCidrList`, shared with webhooks).
 */
export function loadUnfurlConfig(env: Env): UnfurlConfig {
  return {
    enabled: env.WAFFLEBASE_CHAT_UNFURL_ENABLED?.trim() === 'true',
    allowHttp: env.WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP?.trim() === 'true',
    allowedCidrs: parseCidrList(env.WAFFLEBASE_CHAT_UNFURL_ALLOWED_CIDRS),
  };
}
