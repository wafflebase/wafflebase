/**
 * A share token's shape: the schema's `@default(uuid())`. One definition, so
 * the share host's rewrite (`share-host.ts`) and the log redaction
 * (`logging/log-safe-url.ts`) cannot drift apart: a token the share host
 * serves at the root must also be one the logs blank there.
 */
export const SHARE_TOKEN_PATTERN =
  '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const SHARE_TOKEN = new RegExp(`^${SHARE_TOKEN_PATTERN}$`, 'i');

/** Whether a path segment has the share token's shape. */
export function isShareToken(segment: string): boolean {
  return SHARE_TOKEN.test(segment);
}
