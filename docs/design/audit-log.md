---
title: audit-log
target-version: 0.7.5
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Audit Log

## Summary

Every change to who can reach a workspace, and every removal or move of a
document, leaves a row in `AuditLog`: who did it, how they were signed in,
to what, and when. Workspace owners read it at **Settings → Audit log**,
filter it, and download it as CSV. Events that belong to no workspace (account
changes, refused sign-ups, deleted workspaces) go to the server's admins.
Rows are kept for `AUDIT_LOG_RETENTION_DAYS`, 365 by default.

## Goals / Non-Goals

### Goals

- An owner can answer "who gave this person access" and "who deleted this".
- A new route or caller cannot forget to record: the call is in the service
  that makes the change.
- No secret is ever stored, and a deleted account leaves no name or email.

### Non-Goals

- Reads and content edits. Opening a document or typing in it is not
  recorded; [revision history](revision-history.md) covers content.
- Tamper evidence. Whoever can write to the database can change the log.
- `/api/v1`, CLI or MCP access to the log, and webhook events for it (the
  audit pack in [webhooks.md](webhooks.md)). Owners read it in the app.
- A page for server-wide events. `/admin/accounts` downloads them as CSV.

## Proposal Details

### Recording

```ts
AuditService.record(entry, tx?)
AuditService.recordMany(entries, tx?)

entry = { action, actorUserId, workspaceId | null,
          targetType, targetId, targetName?, metadata? }
```

`AuditModule` depends on Prisma only, so any module can import it. Every
entry is built in `src/audit/audit-entries.ts` (members through
`recordMember`), so what the log stores can be read in one file.

**With a transaction, the row commits or rolls back with the change.** A
failed write fails the change, which is safe: neither happened.

**Without one, the row is written after the change succeeded and never
throws.** The user's action must not report a failure after it happened.
The lost row is an `error` log line, `audit row lost: action=… actor=…
workspace=… target=…`, with ids only.

Changes that have or can cheaply have a transaction use the first form:
documents, folders, members, invites accepted, bulk link removal, webhook
create and on/off, account and workspace deletion. Single-statement changes
use the second: one share link, one API key, invite create and revoke,
workspace settings, webhook edit and delete.

**How the actor acted** is `via`: `session`, `api_key` (with the key's id,
name and prefix) or `oauth` (with the client's id and name).
`AuditContextInterceptor` takes it from what the auth guards put on
`req.user` and carries it in async context, so no service passes it along.
MCP tools call `/api/v1` over loopback with the caller's token, so they are
`oauth` or `api_key` with no code of their own. A job has no `via`.

**Names are snapshots.** Actor name and email, target name and key name are
copied at write time: the log must still read after a rename or deletion.
There are no foreign keys, for the same reason.

### Events

| Action | Recorded in | Metadata |
| --- | --- | --- |
| `share_link.created` | `ShareLinkService.create` | role, expiry, document id and type |
| `share_link.revoked` | `ShareLinkService.delete`, `revokeInWorkspace`, `revokeTemplatePreview`; account deletion | same, and why |
| `pdf_link.created` | `PdfExportLinkService.create` | document type, expiry. The target is the document: a link has no id but its token's hash |
| `api_key.created`, `api_key.revoked` | `ApiKeyService`, `BotService.disconnectHost`, member and bot teardown | prefix, scopes, expiry, whose key, why |
| `invite.created`, `invite.revoked`, `invite.accepted` | `WorkspaceService`; account deletion | role, expiry |
| `member.joined` | `WorkspaceService.create` and `acceptInvite`, `UserService` (sign-up, GitHub claim), `BotService.create` | role, email, why |
| `member.removed`, `member.left` | `member-teardown.ts`, `bot-teardown.ts` | role, email |
| `member.role_changed` | `UserService.claimGithubWorkspaces`, the only path that changes a role | from, to |
| `document.trashed`, `.restored`, `.deleted`, `.moved` | `DocumentService` | type; for a move, both folders |
| `folder.deleted`, `folder.moved` | `FolderService` | how many documents and subfolders |
| `workspace.renamed`, `workspace.settings_changed` | `WorkspaceService.update` | from, to |
| `workspace.deleted` | `WorkspaceService.remove`; account deletion | slug, document count |
| `webhook.created`, `.changed`, `.deleted` | `WebhookService`, `WebhookDeliveryWorker` (auto-disable), member teardown | host, what changed |
| `account.created`, `account.suspended`, `account.restored`, `signup.refused` | `UserService.createUserWithWorkspace`; `AccountSuspensionService` | A refused sign-up keeps the domain only, never the address |

- `share_link.changed` is defined and never recorded: no route edits a link.
- Creating, renaming and copying a document, and moving a folder inside its
  workspace, change nobody's access and are not recorded.
- The trash has no automatic purge ([document-trash.md](document-trash.md)).
  Whatever adds one goes through `DocumentService` and records with a null
  actor.
- `actorUserId` is null when no person acted: the auto-disable of a failing
  webhook, and a template takedown, whose reviewer is not a member and is not
  named to the workspace.

**Bulk.** Documents somebody selected are one row each, however many: the
question asked later is about one document. A folder is one row with counts,
since it can hold thousands that nobody picked.

**Two workspaces.** A document or folder that moves between workspaces is a
row in each. Each side has its own folder's name and the other workspace's
id, nothing more: an owner of one need not be in the other.

**A deleted workspace** has no owner left to ask, so `workspace.deleted` has
no workspace and goes to server admins. The rows it had stay until they
expire, readable by nobody.

### What is never stored

Share, invite and PDF link tokens, API key values and hashes, webhook secrets, and
webhook URLs, which are often credentials themselves; the host is kept. Tests
search the stored rows for the real values.

### Reading

| Route | Who |
| --- | --- |
| `GET /workspaces/:id/audit-log` | owner |
| `GET /workspaces/:id/audit-log/actors` | owner |
| `GET /workspaces/:id/audit-log/export` | owner |
| `GET /admin/audit-log`, `/export` | `WAFFLEBASE_ADMIN_IDS` |

All are JWT only: a leaked API key must not list who the people here are. A
non-owner gets what `assertOwner` answers on the other owner-only settings,
`403`. The admin routes return only rows with no workspace.

- Filters: `action` (a name, or a group such as `share_link`), `actorId`,
  `from` (inclusive) and `to` (exclusive), so ranges neither overlap nor gap.
- Pages are keyed on `(createdAt, id)`. A bulk write gives many rows one
  instant, so `createdAt` alone would skip or repeat.
- The CSV streams in batches of 1,000 rows up to the newest 50,000. Past
  that, `X-Audit-Log-Truncated: true` and the page says so. A read that fails
  midway cuts the connection, so the browser reports a failed download and
  not a short file. Cells that a spreadsheet would run as a formula get a
  leading `'`: titles are written by anyone who can edit.

The page renders a name it does not know as the server sent it, so a newer
server never leaves a blank row.

### Retention and deleted accounts

`AuditRetentionService` deletes expired rows at boot and hourly, 1,000 at a
time. Several replicas can run it at once. A value that is not a whole number
of days from 1 to 36,500 stops the boot: guessing would delete history or
keep it forever.

Deleting an account calls `AuditService.scrubPerson` in the same transaction:

- rows they acted in lose their name and email and keep the id, so one
  person's actions still read as one person's;
- rows about them lose the name, and `name`, `username`, `email` and `photo`
  in the metadata;
- rows about the workspaces that go with them lose name and metadata, since a
  first workspace is named after its owner;
- `signup.refused` rows hold no address, only its domain, so there is nothing
  to remove.

Metadata refers to other people by id only (`ownerUserId`), so a new event
must not put anyone's name there but the target user's.

## Risks and Mitigation

| Risk | Mitigation |
| --- | --- |
| A best-effort row is lost | `error` log with action, actor, workspace and target; alert on `audit row lost` |
| Audit writes slow a bulk operation | One `createMany` per 1,000 rows and one actor lookup per call |
| A free-text name (document title, key name) contains someone's name or a secret | Not detectable; it expires with the row |
| A new write path skips the log | The call is in the service, not the controller, and the web and `/api/v1` routes share it |
| Direct database changes and seed scripts are not recorded | Out of scope; they have no actor |
