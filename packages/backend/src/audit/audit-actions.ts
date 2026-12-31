/**
 * Every action the audit log records (docs/design/audit-log.md). `<group>.<verb>`;
 * the group is what the filter offers as "everything about share links".
 *
 * A name is stored and exported, so it is never renamed or reused. A client
 * must render a name it does not know: a newer server may send one.
 */
export const AUDIT_ACTIONS = [
  'share_link.created',
  // No route edits a link today (it is revoked and made again). Named now so
  // the first one that does has nothing to invent.
  'share_link.changed',
  'share_link.revoked',
  // A link that downloads one document as a PDF without signing in. It expires
  // in minutes and nothing revokes it.
  'pdf_link.created',
  'api_key.created',
  'api_key.revoked',
  'invite.created',
  'invite.revoked',
  'invite.accepted',
  'member.joined',
  'member.removed',
  'member.left',
  'member.role_changed',
  'document.trashed',
  'document.restored',
  'document.deleted',
  'document.moved',
  'folder.deleted',
  'folder.moved',
  'workspace.renamed',
  'workspace.settings_changed',
  'workspace.deleted',
  'webhook.created',
  'webhook.changed',
  'webhook.deleted',
  // Server-wide: recorded with no workspace, read by server admins.
  'account.created',
  'account.suspended',
  'account.restored',
  'signup.refused',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** The actions a filter value names: a whole group, or itself. */
export function expandActionFilter(value: string): string[] {
  const group = AUDIT_ACTIONS.filter((a) => a.startsWith(`${value}.`));
  return group.length > 0 ? group : [value];
}
