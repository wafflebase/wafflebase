import { createHmac } from 'crypto';

/**
 * The pseudonymous visitor id a member view is recorded under
 * (`docs/design/workspace-analytics-tabs.md` § Privacy): `m:` plus the
 * first 32 hex chars of HMAC-SHA256(secret, `analytics-member:<userId>`).
 *
 * Stable per person, so unique-viewer counts still count people, but the
 * row holds no user id and the pseudonym cannot be reversed or recomputed
 * without the server's secret.
 */
export function memberVisitorId(
  userId: number | string,
  secret: string,
): string {
  const digest = createHmac('sha256', secret)
    .update(`analytics-member:${userId}`)
    .digest('hex');
  return `m:${digest.slice(0, 32)}`;
}
