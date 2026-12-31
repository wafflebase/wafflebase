import type { Document, Folder, Prisma } from '@prisma/client';
import { hostOf } from '../webhook/webhook.dto';
import type { AuditEntry } from './audit.service';

/**
 * What an audit row says about each kind of thing. In one place so that what
 * the log stores can be read at a glance: ids, names, roles, dates and key
 * prefixes, never a token, a key value, a URL or a secret.
 */

/** What an audit row says about the document a link opens. */
export const AUDITED_DOCUMENT = {
  id: true,
  title: true,
  type: true,
  workspaceId: true,
} as const satisfies Prisma.DocumentSelect;
export type AuditedDocument = Prisma.DocumentGetPayload<{
  select: typeof AUDITED_DOCUMENT;
}>;

/** An audit row about a link. Carries its id, never its token. */
export function shareLinkEntry(
  action: 'share_link.created' | 'share_link.revoked',
  link: { id: string; role: string; expiresAt: Date | null },
  document: AuditedDocument,
  actorUserId: number | null,
  reason?: string,
): AuditEntry {
  return {
    action,
    actorUserId,
    workspaceId: document.workspaceId,
    targetType: 'share_link',
    targetId: link.id,
    // A link has no name of its own; people know it by what it opens.
    targetName: document.title,
    metadata: {
      role: link.role,
      expiresAt: link.expiresAt?.toISOString() ?? null,
      documentId: document.id,
      documentType: document.type,
      ...(reason ? { reason } : {}),
    },
  };
}

/**
 * An audit row about a PDF download link. About the document: the link has no
 * id but its token's hash, which is not stored here.
 */
export function pdfLinkEntry(
  document: AuditedDocument,
  expiresAt: Date,
  actorUserId: number,
): AuditEntry {
  return {
    action: 'pdf_link.created',
    actorUserId,
    workspaceId: document.workspaceId,
    targetType: 'document',
    targetId: document.id,
    targetName: document.title,
    metadata: {
      documentType: document.type,
      expiresAt: expiresAt.toISOString(),
    },
  };
}

/** The columns {@link apiKeyEntry} describes a key by. */
export const AUDITED_API_KEY = {
  id: true,
  name: true,
  prefix: true,
  scopes: true,
  createdBy: true,
  expiresAt: true,
  workspaceId: true,
} as const;

/** An audit row about a key. Carries the prefix, never the key or its hash. */
export function apiKeyEntry(
  action: 'api_key.created' | 'api_key.revoked',
  key: {
    id: string;
    name: string;
    prefix: string;
    scopes: string[];
    createdBy: number;
    expiresAt: Date | null;
    workspaceId: string;
  },
  actorUserId: number | null,
  reason?: string,
): AuditEntry {
  return {
    action,
    actorUserId,
    workspaceId: key.workspaceId,
    targetType: 'api_key',
    targetId: key.id,
    targetName: key.name,
    metadata: {
      prefix: key.prefix,
      scopes: key.scopes,
      expiresAt: key.expiresAt?.toISOString() ?? null,
      // Who the key acts as, which need not be who did this.
      ownerUserId: key.createdBy,
      ...(reason ? { reason } : {}),
    },
  };
}

/** An audit row about an invite. Carries its id, never its token. */
export function inviteEntry(
  action: 'invite.created' | 'invite.revoked' | 'invite.accepted',
  invite: {
    id: string;
    workspaceId: string;
    role: string;
    expiresAt: Date | null;
  },
  actorUserId: number,
): AuditEntry {
  return {
    action,
    actorUserId,
    workspaceId: invite.workspaceId,
    targetType: 'invite',
    targetId: invite.id,
    metadata: {
      role: invite.role,
      expiresAt: invite.expiresAt?.toISOString() ?? null,
    },
  };
}

/**
 * An audit row about a deleted workspace. Recorded server-wide: once the
 * workspace is gone it has no owner to read its log, so the one row that says
 * who deleted it goes where a server admin can find it.
 */
export function workspaceDeletedEntry(
  workspace: { id: string; name: string; slug: string },
  documents: number,
  actorUserId: number,
): AuditEntry {
  return {
    action: 'workspace.deleted',
    actorUserId,
    workspaceId: null,
    targetType: 'workspace',
    targetId: workspace.id,
    targetName: workspace.name,
    metadata: { slug: workspace.slug, documents },
  };
}

/**
 * An audit row about a webhook. Carries the URL's host only: the full URL is
 * often itself a credential (a Slack or Zapier hook), and its secret never
 * leaves the webhook.
 */
export function webhookEntry(
  action: 'webhook.created' | 'webhook.changed' | 'webhook.deleted',
  webhook: { id: string; name: string; url: string; workspaceId: string },
  actorUserId: number | null,
  metadata: Record<string, unknown> = {},
): AuditEntry {
  return {
    action,
    actorUserId,
    workspaceId: webhook.workspaceId,
    targetType: 'webhook',
    targetId: webhook.id,
    targetName: webhook.name,
    metadata: { host: hostOf(webhook.url), ...metadata },
  };
}

/** An audit row about one document. */
export function documentEntry(
  action: 'document.trashed' | 'document.restored' | 'document.deleted',
  doc: Pick<Document, 'id' | 'title' | 'type' | 'workspaceId'>,
  actorUserId: number | null,
): AuditEntry {
  return {
    action,
    actorUserId,
    workspaceId: doc.workspaceId,
    targetType: 'document',
    targetId: doc.id,
    targetName: doc.title,
    metadata: { documentType: doc.type },
  };
}

/**
 * The audit rows of documents that moved; one that stayed put has none. A
 * move across workspaces is a row in each, which gives the other side's
 * workspace id and nothing more: an owner of one need not be in the other.
 */
export async function documentMoveEntries(
  tx: Prisma.TransactionClient,
  moves: Array<{ before: Document; after: Document }>,
  actorUserId: number | null,
): Promise<AuditEntry[]> {
  const moved = moves.filter(
    ({ before, after }) =>
      before.workspaceId !== after.workspaceId ||
      before.folderId !== after.folderId,
  );
  const folderIds = [
    ...new Set(moved.flatMap((m) => [m.before.folderId, m.after.folderId])),
  ].filter((id) => id !== null);
  const names = new Map(
    folderIds.length === 0
      ? []
      : (
          await tx.folder.findMany({
            where: { id: { in: folderIds } },
            select: { id: true, name: true },
          })
        ).map((f) => [f.id, f.name]),
  );
  const folder = (id: string | null) =>
    id === null ? null : { id, name: names.get(id) ?? null };
  const entry = (doc: Document, metadata: object): AuditEntry => ({
    action: 'document.moved',
    actorUserId,
    workspaceId: doc.workspaceId,
    targetType: 'document',
    targetId: doc.id,
    targetName: doc.title,
    metadata: { documentType: doc.type, ...metadata },
  });
  return moved.flatMap(({ before, after }) => {
    const fromFolder = folder(before.folderId);
    const toFolder = folder(after.folderId);
    return before.workspaceId === after.workspaceId
      ? [entry(after, { fromFolder, toFolder })]
      : [
          entry(before, { fromFolder, toWorkspaceId: after.workspaceId }),
          entry(after, { toFolder, fromWorkspaceId: before.workspaceId }),
        ];
  });
}

/**
 * An audit row about a folder operation. One row however much was in it: a
 * folder can hold thousands of documents nobody picked one by one, so the row
 * says how many instead of naming each.
 */
export function folderEntry(
  action: 'folder.deleted' | 'folder.moved',
  folder: Pick<Folder, 'id' | 'name' | 'workspaceId'>,
  actorUserId: number | null,
  metadata: { documents: number; subfolders: number } & Record<string, unknown>,
): AuditEntry {
  return {
    action,
    actorUserId,
    workspaceId: folder.workspaceId,
    targetType: 'folder',
    targetId: folder.id,
    targetName: folder.name,
    metadata,
  };
}
