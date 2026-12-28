/** What changed, field by field, as an audit row's `metadata.changes`. */
export type AuditChanges = Record<string, { from: unknown; to: unknown }>;

/** The named fields that differ, or `null` when none does. */
export function changedFields<T extends object>(
  before: T,
  after: T,
  fields: ReadonlyArray<keyof T & string>,
): AuditChanges | null {
  const changes: AuditChanges = {};
  for (const field of fields) {
    const from = before[field];
    const to = after[field];
    // Values are scalars or lists of them, so their JSON decides.
    if (JSON.stringify(from) !== JSON.stringify(to)) {
      changes[field] = { from, to };
    }
  }
  return Object.keys(changes).length > 0 ? changes : null;
}
