export const AUDIT_RETENTION_ENV = 'AUDIT_LOG_RETENTION_DAYS';
export const DEFAULT_AUDIT_RETENTION_DAYS = 365;
/** A century; past it the cutoff date stops being meaningful. */
const MAX_AUDIT_RETENTION_DAYS = 36_500;

/**
 * Days an audit row is kept. A value that is not a whole number of days
 * stops the boot: guessing would either delete records the operator meant to
 * keep or keep ones they promised to delete.
 */
export function auditRetentionDays(env: NodeJS.ProcessEnv): number {
  const raw = env[AUDIT_RETENTION_ENV]?.trim();
  if (!raw) return DEFAULT_AUDIT_RETENTION_DAYS;
  const days = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!(days >= 1 && days <= MAX_AUDIT_RETENTION_DAYS)) {
    throw new Error(
      `${AUDIT_RETENTION_ENV} must be a whole number of days from 1 to ` +
        `${MAX_AUDIT_RETENTION_DAYS}; got "${raw}"`,
    );
  }
  return days;
}
