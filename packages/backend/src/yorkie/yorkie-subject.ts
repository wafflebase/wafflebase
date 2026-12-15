/**
 * The `subject` the Yorkie auth webhook returns for an end user, and that
 * Yorkie hands back on every `DocumentChangeEvent` pushed under that auth
 * check. Yorkie treats it as opaque; this module is the one place that knows
 * its shape, so the producer (`YorkieAuthController`) and the consumer
 * (`YorkieEventController`) cannot drift apart.
 *
 * Only end users get one. A share-link visitor is nobody in particular and the
 * backend's service token acts for no user, so neither can be the actor of a
 * notification. See `docs/design/notifications.md`.
 */
const SUBJECT_PREFIX = 'user:';
const SUBJECT_PATTERN = /^user:([1-9][0-9]{0,15})$/;

/** `user:<id>`, or `undefined` for an id that is not a positive integer. */
export function formatYorkieSubject(userId: number): string | undefined {
  return Number.isSafeInteger(userId) && userId > 0
    ? `${SUBJECT_PREFIX}${userId}`
    : undefined;
}

/**
 * The user id inside a `user:<id>` subject, or `null` for anything else —
 * absent, another identity kind, or malformed. Callers ignore the event
 * rather than throw: the value arrives over a webhook.
 */
export function parseYorkieSubject(subject: unknown): number | null {
  if (typeof subject !== 'string') return null;
  const match = SUBJECT_PATTERN.exec(subject);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}
