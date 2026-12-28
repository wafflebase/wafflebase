/** Route, anchor and query keys of the audit log. */

/** The `id` of the settings section that leads to the log. */
export const AUDIT_LOG_SECTION_ID = "audit-log" as const;

/** Where the log lives. `workspaceRef` is the URL's id or slug. */
export function auditLogPath(workspaceRef: string) {
  return `/w/${encodeURIComponent(workspaceRef)}/settings/audit-log`;
}

export const auditLogQueryKey = (workspaceId: string | undefined) => [
  "workspaces",
  workspaceId,
  "audit-log",
];
