import {
  BadRequestException,
  Injectable,
  ForbiddenException,
  Logger,
  NotFoundException,
  GoneException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { changedFields } from '../audit/audit-changes';
import { inviteEntry, workspaceDeletedEntry } from '../audit/audit-entries';
import { type AuditEntry, AuditService } from '../audit/audit.service';
import { announceMembershipRaw } from '../chat/chat-bus';
import {
  createDefaultChannel,
  joinDefaultChannel,
} from '../chat/default-channel';
import { PrismaService } from '../database/prisma.service';
import { lockWorkspaceBlobIds } from '../file/document-blobs';
import { FileService } from '../file/file.service';
import { SampleSeedService } from '../sample/sample-seed.service';
import { NotificationService } from '../notification/notification.service';
import { WebhookEventService } from '../webhook/webhook-event.service';
import { removeMemberInTx } from './member-teardown';
import { nextWorkspacePosition } from './workspace-position';

export { WORKSPACE_CONTENT_NOTIFICATION_TYPES } from './bot-teardown';

/**
 * The `User` columns every member of a workspace receives about every other
 * member: what the member list and the @-mention picker render. An allowlist,
 * not a denylist, so a column added to `User` later (a provider subject, a
 * stored refresh token, a bot's management fields) stays private until it is
 * deliberately added here. `kind` is included so the UI can badge a bot.
 */
export const MEMBER_USER_SELECT = {
  id: true,
  username: true,
  email: true,
  photo: true,
  kind: true,
} as const satisfies Prisma.UserSelect;

@Injectable()
export class WorkspaceService {
  private readonly logger = new Logger(WorkspaceService.name);

  constructor(
    private prisma: PrismaService,
    private readonly notifications: NotificationService,
    private readonly webhookEvents: WebhookEventService,
    private readonly samples: SampleSeedService,
    private readonly files: FileService,
    private readonly audit: AuditService,
  ) {}

  async create(userId: number, data: { name: string }) {
    const slug = await this.generateUniqueSlug(data.name);
    const created = await this.prisma.$transaction(async (tx) => {
      const workspace = await tx.workspace.create({
        data: { name: data.name, slug },
      });
      await tx.workspaceMember.create({
        data: {
          workspaceId: workspace.id,
          userId,
          role: 'owner',
          position: await nextWorkspacePosition(tx, userId),
        },
      });
      await createDefaultChannel(tx, workspace.id, userId);
      // A brand-new workspace has no webhook yet, so this reaches nobody
      // today. Emitted anyway: every path that creates a membership emits,
      // so none can be the one that silently does not.
      await this.webhookEvents.emitMemberEvent(tx, {
        type: 'member.joined',
        workspaceId: workspace.id,
        actor: userId,
        userId,
        role: 'owner',
      });
      await this.audit.recordMember(tx, {
        action: 'member.joined',
        workspaceId: workspace.id,
        actorUserId: userId,
        userId,
        metadata: { role: 'owner', reason: 'workspace_created' },
      });
      return workspace;
    });
    // After commit: the sample writes a Yorkie document, which no Prisma
    // transaction can hold. Never throws (docs/design/onboarding.md).
    try {
      await this.samples.seedWelcome(created.id);
    } catch (error) {
      // `seedWelcome` swallows its own errors; this is the second wall.
      this.logger.warn(`welcome sample seed threw: ${String(error)}`);
    }
    return created;
  }

  async findAllByUser(userId: number) {
    const memberships = await this.prisma.workspaceMember.findMany({
      where: { userId },
      include: { workspace: true },
      orderBy: [
        { position: 'asc' },
        { joinedAt: 'asc' },
        { workspaceId: 'asc' },
      ],
    });
    return memberships.map((m) => m.workspace);
  }

  /**
   * Rewrite the caller's own workspace order. `workspaceIds` must name every
   * workspace they belong to exactly once — a partial or stale list (a
   * workspace joined or left in another tab) is refused rather than guessed
   * at, so the client refetches and retries. Only the caller's membership
   * rows change; other members' orders are their own.
   */
  async reorder(userId: number, workspaceIds: string[]) {
    await this.prisma.$transaction(async (tx) => {
      const memberships = await tx.workspaceMember.findMany({
        where: { userId },
        select: { workspaceId: true },
      });
      const joined = new Set(memberships.map((m) => m.workspaceId));
      const given = new Set(workspaceIds);
      if (
        given.size !== workspaceIds.length ||
        given.size !== joined.size ||
        workspaceIds.some((id) => !joined.has(id))
      ) {
        throw new BadRequestException(
          'workspaceIds must list each of your workspaces exactly once',
        );
      }
      for (const [position, workspaceId] of workspaceIds.entries()) {
        await tx.workspaceMember.update({
          where: { workspaceId_userId: { workspaceId, userId } },
          data: { position },
        });
      }
    });
    return this.findAllByUser(userId);
  }

  /**
   * The user's `(workspaceId, role)` across every workspace they belong to.
   * Lets callers resolve per-workspace ownership without an N+1 of
   * `assertMember` — e.g. the documents list annotating each row with whether
   * the caller may manage (delete/move) it.
   */
  async findMembershipsByUser(userId: number) {
    return this.prisma.workspaceMember.findMany({
      where: { userId },
      select: { workspaceId: true, role: true },
    });
  }

  async findOne(idOrSlug: string, userId: number) {
    const isUUID =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        idOrSlug,
      );
    const workspace = await this.prisma.workspace.findUnique({
      where: isUUID ? { id: idOrSlug } : { slug: idOrSlug },
      include: {
        members: { include: { user: { select: MEMBER_USER_SELECT } } },
      },
    });
    if (!workspace) throw new NotFoundException('Workspace not found');
    const isMember = workspace.members.some((m) => m.userId === userId);
    if (!isMember)
      throw new ForbiddenException('Not a member of this workspace');
    return workspace;
  }

  async update(
    workspaceId: string,
    userId: number,
    data: { name?: string; slug?: string; chatEnabled?: boolean },
  ) {
    await this.assertOwner(workspaceId, userId);
    const before = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
    });
    const after = await this.prisma.workspace.update({
      where: { id: workspaceId },
      data,
    });
    if (before) {
      const entry = (
        action: 'workspace.renamed' | 'workspace.settings_changed',
        metadata: Record<string, unknown>,
      ): AuditEntry => ({
        action,
        actorUserId: userId,
        workspaceId,
        targetType: 'workspace',
        targetId: workspaceId,
        targetName: after.name,
        metadata,
      });
      const entries: AuditEntry[] = [];
      if (before.name !== after.name) {
        entries.push(
          entry('workspace.renamed', { from: before.name, to: after.name }),
        );
      }
      const changes = changedFields(before, after, ['slug', 'chatEnabled']);
      if (changes) {
        entries.push(entry('workspace.settings_changed', { changes }));
      }
      await this.audit.recordMany(entries);
    }
    return after;
  }

  async remove(workspaceId: string, userId: number) {
    await this.assertOwner(workspaceId, userId);
    const workspaceCount = await this.prisma.workspaceMember.count({
      where: { userId },
    });
    if (workspaceCount <= 1) {
      throw new ForbiddenException('Cannot delete your last workspace');
    }
    // The delete cascades the document rows but not the blobs they own —
    // pdf/image/file originals and every document's preview renditions — so
    // they are read, rows locked, in the same transaction as the delete (a
    // preview uploaded in between would otherwise leak) and removed once it
    // has committed (a rolled-back delete must not have lost any file).
    // The cascade of a large workspace can outlast the 5 s interactive
    // default, which would now fail a delete that used to succeed.
    const { deleted, blobIds } = await this.prisma.$transaction(
      async (tx) => {
        const blobIds = await lockWorkspaceBlobIds(tx, [workspaceId]);
        const documents = await tx.document.count({ where: { workspaceId } });
        const deleted = await tx.workspace.delete({
          where: { id: workspaceId },
        });
        await this.audit.record(
          workspaceDeletedEntry(deleted, documents, userId),
          tx,
        );
        return { deleted, blobIds };
      },
      { timeout: 60_000 },
    );
    // Best-effort: the workspace is already gone, and an orphaned blob is
    // cheaper than failing a delete that succeeded.
    for (const id of blobIds) {
      await this.files.delete(id).catch((err: unknown) => {
        this.logger.warn(
          `Failed to delete blob ${id}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
    }
    return deleted;
  }

  async removeMember(
    workspaceId: string,
    requesterId: number,
    targetUserId: number,
  ) {
    if (requesterId !== targetUserId) {
      await this.assertOwner(workspaceId, requesterId);
    }
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: targetUserId } },
    });
    if (!member) throw new NotFoundException('Member not found');
    if (member.role === 'owner' && requesterId === targetUserId) {
      throw new ForbiddenException('Owner cannot leave their own workspace');
    }
    const { deleted, announce } = await this.prisma.$transaction((tx) =>
      removeMemberInTx(tx, this.webhookEvents, this.audit, {
        workspaceId,
        actor: requesterId,
        userId: targetUserId,
        role: member.role,
      }),
    );
    await this.announceChatMembership(announce);
    return deleted;
  }

  /**
   * Tells every replica's chat hub that these channels' member sets changed,
   * so a removed member's open stream stops receiving them at once — and a
   * new one's starts. A raw `pg_notify` keeps `WorkspaceModule` from
   * depending on the chat module's providers.
   */
  private announceChatMembership(channelIds: string[]): Promise<void> {
    return announceMembershipRaw(this.prisma, channelIds, this.logger);
  }

  async createInvite(
    workspaceId: string,
    userId: number,
    data: { role?: string; expiration?: string },
  ) {
    await this.assertOwner(workspaceId, userId);
    const expiresAt = data.expiration
      ? this.parseExpiration(data.expiration)
      : null;
    const invite = await this.prisma.workspaceInvite.create({
      data: {
        workspaceId,
        createdBy: userId,
        role: data.role || 'member',
        expiresAt,
      },
    });
    await this.audit.record(inviteEntry('invite.created', invite, userId));
    return invite;
  }

  async findInvites(workspaceId: string, userId: number) {
    await this.assertOwner(workspaceId, userId);
    return this.prisma.workspaceInvite.findMany({
      where: { workspaceId },
    });
  }

  async revokeInvite(workspaceId: string, inviteId: string, userId: number) {
    await this.assertOwner(workspaceId, userId);
    // Scope the delete to the workspace the caller owns: deleting by id alone
    // would let an owner of one workspace revoke another workspace's invite.
    const resolvedId = await this.resolveId(workspaceId);
    const where = { id: inviteId, workspaceId: resolvedId };
    const invite = await this.prisma.workspaceInvite.findFirst({ where });
    const { count } = await this.prisma.workspaceInvite.deleteMany({ where });
    if (!invite || count === 0) throw new NotFoundException('Invite not found');
    await this.audit.record(inviteEntry('invite.revoked', invite, userId));
    return { id: inviteId };
  }

  async acceptInvite(token: string, userId: number) {
    const invite = await this.prisma.workspaceInvite.findUnique({
      where: { token },
    });
    if (!invite) throw new NotFoundException('Invite not found');
    if (invite.expiresAt && invite.expiresAt < new Date()) {
      throw new GoneException('Invite has expired');
    }
    const existing = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId: invite.workspaceId, userId },
      },
    });
    // Accepting is idempotent: an already-member is sent to the workspace
    // rather than erroring, so a re-visited invite link just opens it. The
    // invite never changes the role of an existing member.
    if (existing) {
      return { workspaceId: invite.workspaceId };
    }
    // Joining the workspace joins its default channel in the same
    // transaction, so nobody is a member without being in #general.
    let defaultChannelId: string | null;
    try {
      defaultChannelId = await this.prisma.$transaction(async (tx) => {
        await tx.workspaceMember.create({
          data: {
            workspaceId: invite.workspaceId,
            userId,
            role: invite.role,
            position: await nextWorkspacePosition(tx, userId),
          },
        });
        await this.webhookEvents.emitMemberEvent(tx, {
          type: 'member.joined',
          workspaceId: invite.workspaceId,
          actor: userId,
          userId,
          role: invite.role,
        });
        await this.audit.record(
          inviteEntry('invite.accepted', invite, userId),
          tx,
        );
        await this.audit.recordMember(tx, {
          action: 'member.joined',
          workspaceId: invite.workspaceId,
          actorUserId: userId,
          userId,
          metadata: { role: invite.role, reason: 'invite' },
        });
        return joinDefaultChannel(tx, invite.workspaceId, userId);
      });
    } catch (err) {
      // A concurrent accept (double-click, two tabs) can create the row
      // between the check above and here; treat the unique-constraint clash
      // as an idempotent success rather than surfacing a 500.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return { workspaceId: invite.workspaceId };
      }
      throw err;
    }
    if (defaultChannelId) {
      await this.announceChatMembership([defaultChannelId]);
    }

    // Only a genuinely new membership notifies — both idempotent paths above
    // return before reaching here. Joining must not fail because the
    // notification write did, so this is best-effort.
    try {
      await this.notifications.createMemberJoined({
        workspaceId: invite.workspaceId,
        joinerId: userId,
        inviteCreatorId: invite.createdBy,
      });
    } catch (err) {
      this.logger.warn(
        `member-joined notification failed for workspace=${invite.workspaceId}: ${err}`,
      );
    }
    return { workspaceId: invite.workspaceId };
  }

  async resolveId(idOrSlug: string): Promise<string> {
    const isUUID =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        idOrSlug,
      );
    if (isUUID) return idOrSlug;
    const workspace = await this.prisma.workspace.findUnique({
      where: { slug: idOrSlug },
      select: { id: true },
    });
    if (!workspace) throw new NotFoundException('Workspace not found');
    return workspace.id;
  }

  async assertMember(workspaceId: string, userId: number) {
    const resolvedId = await this.resolveId(workspaceId);
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: resolvedId, userId } },
    });
    if (!member) throw new ForbiddenException('Not a member of this workspace');
    return member;
  }

  async assertOwner(workspaceId: string, userId: number) {
    const resolvedId = await this.resolveId(workspaceId);
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: resolvedId, userId } },
    });
    if (!member || member.role !== 'owner') {
      throw new ForbiddenException(
        'Only workspace owner can perform this action',
      );
    }
    return member;
  }

  private parseExpiration(expiration: string): Date {
    const match = expiration.match(/^(\d+)([hd])$/);
    if (!match) throw new Error('Invalid expiration format');
    const [, value, unit] = match;
    const ms =
      unit === 'h' ? Number(value) * 3600000 : Number(value) * 86400000;
    return new Date(Date.now() + ms);
  }

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private async generateUniqueSlug(name: string): Promise<string> {
    // Names with no ASCII alphanumerics (e.g. all-CJK or emoji) reduce to an
    // empty string, which would produce an unroutable `/w/` slug. Fall back to
    // a neutral base so the slug is always non-empty and well-formed.
    const base = this.generateSlug(name) || 'workspace';
    const existing = await this.prisma.workspace.findUnique({
      where: { slug: base },
    });
    if (!existing) return base;

    const suffix = Math.random().toString(36).slice(2, 6);
    return `${base}-${suffix}`;
  }
}
