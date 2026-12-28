import { Prisma, WorkspaceMember } from '@prisma/client';
import {
  apiKeyEntry,
  AUDITED_API_KEY,
  webhookEntry,
} from '../audit/audit-entries';
import type { AuditService } from '../audit/audit.service';
import { stopQueuedDeliveries } from '../webhook/webhook-disable';
import type { WebhookEventService } from '../webhook/webhook-event.service';
import {
  removeBotsInTx,
  WORKSPACE_CONTENT_NOTIFICATION_TYPES,
} from './bot-teardown';

/**
 * Removes one member from a workspace inside the caller's transaction, with
 * everything that must not outlive the membership. Returns the deleted
 * membership and the chat channels to announce once the transaction commits
 * (`announceMembershipRaw`), so open streams stop hearing them at once.
 *
 * The one implementation behind `WorkspaceService.removeMember` (an owner
 * removing someone, or a member leaving) and account deletion
 * (`AccountDeletionService`, which leaves every workspace it does not
 * delete), so neither path can forget a half of the teardown.
 */
export async function removeMemberInTx(
  tx: Prisma.TransactionClient,
  webhookEvents: Pick<WebhookEventService, 'emitMemberEvent'>,
  audit: AuditService,
  input: {
    workspaceId: string;
    actor: number;
    userId: number;
    role: string;
  },
): Promise<{ deleted: WorkspaceMember; announce: string[] }> {
  const { workspaceId, actor, userId, role } = input;

  // Removing somebody also revokes every API key they minted here. The live
  // membership check in `WorkspaceScopeGuard` already refuses such a key at
  // request time, but that is a *suspension*: re-adding the user later would
  // silently reactivate keys nobody re-issued. Revoking the rows makes the
  // removal permanent, and keeps the two halves in one transaction so a key
  // can never survive a committed removal.
  //
  // Their webhooks here are disabled in it too (`creator_removed`): a
  // webhook keeps exporting workspace data with nobody calling anything,
  // so it must not outlive the authority of whoever registered it. A
  // remaining owner takes one over by re-enabling it.
  //
  // Chat memberships go in the same transaction for the same reason: a
  // private channel's or DM's events fan out on `ChatChannelMember` rows,
  // so a row that outlived the workspace membership would keep delivering
  // that workspace's events to somebody who no longer belongs to it.
  // (Public channels fan out on workspace membership; see below.)
  const deleted = await tx.workspaceMember.delete({
    where: { workspaceId_userId: { workspaceId, userId } },
  });
  await audit.recordMember(tx, {
    action: actor === userId ? 'member.left' : 'member.removed',
    workspaceId,
    actorUserId: actor,
    userId,
    metadata: { role },
  });
  const revoked = await tx.apiKey.updateManyAndReturn({
    where: { workspaceId, createdBy: userId, revokedAt: null },
    data: { revokedAt: new Date() },
    select: AUDITED_API_KEY,
  });
  await audit.recordMany(
    revoked.map((key) =>
      apiKeyEntry('api_key.revoked', key, actor, 'member_removed'),
    ),
    tx,
  );
  // Like every other disable, it fails what they still had queued.
  const hooks = await tx.webhook.findMany({
    where: { workspaceId, createdBy: userId, status: 'active' },
    select: { id: true, name: true, url: true, workspaceId: true },
  });
  const hookIds = hooks.map((h) => h.id);
  if (hookIds.length > 0) {
    const now = new Date();
    await tx.webhook.updateMany({
      where: { id: { in: hookIds }, status: 'active' },
      data: {
        status: 'disabled',
        disabledAt: now,
        disabledReason: 'creator_removed',
      },
    });
    await stopQueuedDeliveries(tx, hookIds, now);
    await audit.recordMany(
      hooks.map((hook) =>
        webhookEntry('webhook.changed', hook, actor, {
          changes: { status: { from: 'active', to: 'disabled' } },
          reason: 'creator_removed',
        }),
      ),
      tx,
    );
  }
  await webhookEvents.emitMemberEvent(tx, {
    type: 'member.removed',
    workspaceId,
    actor,
    userId,
    role,
  });
  const memberships = await tx.chatChannelMember.findMany({
    where: { userId, channel: { workspaceId } },
    select: { channelId: true },
  });
  const channelIds = memberships.map((m) => m.channelId);
  await tx.chatChannelMember.deleteMany({
    where: { userId, channelId: { in: channelIds } },
  });
  // Their bots here go with them (chat.md § Bot Members): a bot is
  // managed by its owner, and a bot left behind would keep its paired
  // hosts' read/write keys into a workspace the owner has left. The bot
  // `User` rows stay so their messages keep a name.
  const bots = await tx.user.findMany({
    where: {
      kind: 'bot',
      botOwnerId: userId,
      botWorkspaceId: workspaceId,
      workspaceMembers: { some: { workspaceId } },
    },
    select: { id: true },
  });
  const { channelIds: botChannelIds } = await removeBotsInTx(
    tx,
    webhookEvents,
    audit,
    { workspaceId, botIds: bots.map((b) => b.id), actor },
  );
  for (const id of botChannelIds) {
    if (!channelIds.includes(id)) channelIds.push(id);
  }
  // Their bell rows that quote this workspace go too: a chat row
  // quotes a channel (public ones included) and a comment row quotes a
  // document's comment thread, and they can read neither now. Rows
  // without content (a join, their own template decisions) stay.
  await tx.notification.deleteMany({
    where: {
      recipientId: userId,
      workspaceId,
      type: { in: [...WORKSPACE_CONTENT_NOTIFICATION_TYPES] },
    },
  });
  // A private channel this removal empties is deleted with it. Only
  // its members can read it, so with none left its messages are
  // unreadable by anybody, nobody can rejoin or archive it, and its
  // name would stay reserved forever — the dead end
  // `ChatChannelService.leave` refuses to create. One statement, so
  // the emptiness check and the delete see the same rows. A DM keeps
  // its other participant and a public channel stays open to every
  // workspace member, so neither is touched.
  if (channelIds.length > 0) {
    await tx.chatChannel.deleteMany({
      where: {
        id: { in: channelIds },
        kind: 'private',
        members: { none: {} },
      },
    });
  }
  // A `mem` for any channel also evicts every hub's per-workspace
  // reader set, which is who hears a public channel. Somebody in no
  // channel row (a workspace from before #general) is announced
  // through one of its public channels, or their open stream would
  // keep hearing them until that cache expired.
  const announce =
    channelIds.length > 0
      ? channelIds
      : await tx.chatChannel
          .findFirst({
            where: { workspaceId, kind: 'public' },
            select: { id: true },
          })
          .then((c) => (c ? [c.id] : []));
  return { deleted, announce };
}
