/** The one allowlist behind every `/admin/*` route. */
export const ADMIN_IDS_ENV = 'WAFFLEBASE_ADMIN_IDS';

/**
 * Variables this one replaced. Read only to warn at boot that they no longer
 * do anything (`AdminModule`), never to grant access.
 */
export const RETIRED_ADMIN_ENVS = [
  'WAFFLEBASE_TEMPLATE_REVIEWER_IDS',
  'WAFFLEBASE_MODERATOR_IDS',
] as const;

type ConfigReader = { get<T = string>(key: string): T | undefined };

/**
 * Who may work the admin queues — template review and content reports —
 * read from `WAFFLEBASE_ADMIN_IDS` (comma-separated user ids).
 *
 * Configuration rather than a database role: an operator names the people
 * who answer for the deployment's public gallery and its content, and one
 * list is the whole model. **An unset or empty value means nobody**, which
 * keeps the public gallery shut on a deployment that never configured
 * anything. Anything unparseable is dropped rather than defaulting to a user
 * id, since the failure mode of a typo must not be "grants admin to user 0".
 */
export function parseAdminIds(raw: string | undefined): Set<number> {
  if (!raw) return new Set();
  const ids = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^[0-9]+$/.test(part))
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0);
  return new Set(ids);
}

/** {@link parseAdminIds} over the configured variable. */
export function adminIdsFrom(config: ConfigReader): Set<number> {
  return parseAdminIds(config.get<string>(ADMIN_IDS_ENV));
}

/** Whether `userId` is on the allowlist. A non-integer id never is. */
export function isAdminUser(
  config: ConfigReader,
  userId: number | string | undefined,
): boolean {
  const id = typeof userId === 'string' ? Number(userId) : userId;
  if (typeof id !== 'number' || !Number.isSafeInteger(id)) return false;
  return adminIdsFrom(config).has(id);
}
