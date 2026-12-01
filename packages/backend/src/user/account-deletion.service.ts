import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AppleSignInService,
  openAppleRefreshToken,
} from 'src/auth/apple-signin';
import { appleAuthConfigured } from 'src/auth/oauth-providers';
import { announceMembershipRaw } from 'src/chat/chat-bus';
import { PrismaService } from 'src/database/prisma.service';
import { VALID_FILE_ID_PATTERN } from 'src/file/file.constants';
import { FileService } from 'src/file/file.service';
import { WebhookEventService } from 'src/webhook/webhook-event.service';
import { removeMemberInTx } from 'src/workspace/member-teardown';
import {
  AccountDeletionPlan,
  confirmationMatches,
  MembershipForPlan,
  planAccountDeletion,
} from './account-deletion';

type Tx = Prisma.TransactionClient;

/**
 * Generous on purpose: a user in many workspaces leaves each one in this
 * transaction, and a half-deleted account is the one outcome that must not
 * happen.
 */
const DELETE_TIMEOUT_MS = 60_000;

/**
 * Deletes a person's account (`DELETE /users/me`) — App Store Guideline
 * 5.1.1(v): an app that lets people sign up must let them delete the account
 * from inside it.
 *
 * What happens to each thing that points at the user:
 *
 * - **Workspaces only they are in** (no other person; bots do not count) are
 *   deleted with everything in them — documents, folders, chat, data
 *   sources, webhooks, keys, invites, template listings — by the
 *   workspace's own cascades. The bots in them are deleted too, since they
 *   belong to nothing any more. File-backed documents' blobs are removed
 *   best-effort afterwards, as a permanent document delete does. Yorkie
 *   documents are not removed, which is also what every existing delete
 *   path does.
 * - **Workspaces with other people** are left exactly as a member leaves or
 *   is removed (`removeMemberInTx`): API keys revoked, their webhooks
 *   disabled (`creator_removed`), chat rows, the bots they own there, and
 *   bell rows quoting that workspace removed, `member.removed` emitted.
 * - **A workspace they solely own with other members** blocks the deletion
 *   (409, naming each one). See `planAccountDeletion`.
 * - **What they made in workspaces that stay** stays with the workspace.
 *   Documents and folders lose their author (`SetNull`, so only owners
 *   manage them from then on), chat messages keep their text with no author
 *   (`SetNull`), and the rows whose creator column is required — share
 *   links, template listings, data sources (Postgres, BigQuery, lakehouse)
 *   — pass to the workspace's earliest remaining owner (or member, if it
 *   has no owner), the way a claimed workspace's unattributed documents pass
 *   to its new owner. With nobody left to take a row over it is deleted.
 * - **Personal rows** go: memberships, API keys (rows, not just revoked),
 *   invites they created, notifications addressed to them, pairing codes,
 *   tasks they invoked, template reports, doc styles. Most by cascade; the
 *   rest here.
 * - **Sessions**: tokens are stateless JWTs, so `JwtStrategy` refuses any
 *   token whose user no longer exists, and `/auth/refresh` already did. The
 *   controller expires the cookies on the way out.
 * - **Sign in with Apple**: the stored refresh token is revoked at Apple
 *   (`AppleSignInService.revoke`) once the rows are gone, as Apple requires
 *   of apps offering it. Best-effort, like the blob cleanup: the account is
 *   already deleted, so a failure is logged, not reported.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly webhookEvents: WebhookEventService,
    private readonly files: FileService,
    private readonly appleSignIn: AppleSignInService,
  ) {}

  /** What `deleteAccount` would do right now, for the confirm dialog. */
  async preview(userId: number): Promise<AccountDeletionPlan> {
    return planAccountDeletion(
      userId,
      await this.loadMemberships(this.prisma, userId),
    );
  }

  /**
   * Delete the account, after checking `confirmation` is its email address.
   * Throws 400 on a mismatch and 409 (with `blockingWorkspaces`) when a
   * workspace it solely owns still has other members.
   */
  async deleteAccount(userId: number, confirmation: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Account not found');
    if (user.kind === 'bot') {
      throw new ForbiddenException('A bot account cannot be deleted this way');
    }
    if (!confirmationMatches(confirmation, user.email)) {
      throw new BadRequestException(
        'Type the email address of this account to confirm.',
      );
    }

    const { announce, fileIds } = await this.prisma.$transaction(
      (tx) => this.deleteInTx(tx, userId),
      { timeout: DELETE_TIMEOUT_MS },
    );

    await announceMembershipRaw(this.prisma, announce, this.logger);
    for (const fileId of fileIds) {
      await this.files.delete(fileId).catch((err: unknown) => {
        this.logger.warn(
          `Failed to delete blob ${fileId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
    }
    if (user.appleRefreshToken) {
      await this.revokeApple(userId, user.appleRefreshToken);
    }
    this.logger.log(`Deleted account ${userId}`);
  }

  /** Withdraw the app's Sign in with Apple authorization; never throws. */
  private async revokeApple(userId: number, sealed: string): Promise<void> {
    if (!appleAuthConfigured()) {
      this.logger.warn(
        `Account ${userId} has an Apple refresh token but Sign in with ` +
          'Apple is not configured; it was not revoked at Apple',
      );
      return;
    }
    try {
      await this.appleSignIn.revoke(openAppleRefreshToken(sealed));
    } catch (err) {
      this.logger.warn(
        `Failed to revoke Sign in with Apple for account ${userId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private async deleteInTx(
    tx: Tx,
    userId: number,
  ): Promise<{ announce: string[]; fileIds: string[] }> {
    // Lock the user's workspaces before reading who is in them. An invite
    // accepted concurrently inserts a member row, whose foreign-key check
    // takes a KEY SHARE lock on the workspace row, so it waits for this
    // transaction: nobody can join a workspace between the plan saying "only
    // you are in it" and its deletion.
    const ids = (
      await tx.workspaceMember.findMany({
        where: { userId },
        select: { workspaceId: true },
      })
    ).map((m) => m.workspaceId);
    if (ids.length > 0) {
      await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id IN (${Prisma.join(
        ids,
      )}) FOR UPDATE`;
    }

    const memberships = await this.loadMemberships(tx, userId);
    const plan = planAccountDeletion(userId, memberships);
    if (plan.blockingWorkspaces.length > 0) {
      const names = plan.blockingWorkspaces.map((w) => w.name).join(', ');
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message:
          `You are the only owner of ${names}. Invite another owner or ` +
          `remove the other members first, then delete your account.`,
        blockingWorkspaces: plan.blockingWorkspaces,
      });
    }

    const announce: string[] = [];
    const roleOf = new Map(memberships.map((m) => [m.workspace.id, m.role]));
    for (const workspace of plan.leaveWorkspaces) {
      const { announce: channels } = await removeMemberInTx(
        tx,
        this.webhookEvents,
        {
          workspaceId: workspace.id,
          actor: userId,
          userId,
          role: roleOf.get(workspace.id) ?? 'member',
        },
      );
      announce.push(...channels);
    }

    const fileIds = await this.deleteWorkspaces(
      tx,
      plan.deleteWorkspaces.map((w) => w.id),
    );

    await tx.apiKey.deleteMany({ where: { createdBy: userId } });
    await tx.workspaceInvite.deleteMany({ where: { createdBy: userId } });
    await this.handOver(tx, userId);

    await tx.user.delete({ where: { id: userId } });
    return { announce, fileIds };
  }

  /**
   * Deletes the workspaces and the bots that lived in them. Returns the blob
   * ids of their file-backed documents, removed once the transaction has
   * committed (a rolled-back deletion must not have lost any file).
   */
  private async deleteWorkspaces(tx: Tx, ids: string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const docs = await tx.document.findMany({
      where: { workspaceId: { in: ids }, fileId: { not: null } },
      select: { fileId: true },
    });
    const bots = await tx.user.findMany({
      where: { kind: 'bot', botWorkspaceId: { in: ids } },
      select: { id: true },
    });
    await tx.workspace.deleteMany({ where: { id: { in: ids } } });
    // After the workspaces: their keys reference the bots (`createdBy`),
    // and those go with the workspace.
    if (bots.length > 0) {
      await tx.user.deleteMany({
        where: { id: { in: bots.map((b) => b.id) }, kind: 'bot' },
      });
    }
    return docs
      .map((d) => d.fileId)
      .filter((id): id is string => !!id && VALID_FILE_ID_PATTERN.test(id));
  }

  /**
   * Hands the rows whose creator column is required (`onDelete: Restrict`)
   * to a remaining member of their workspace, or deletes them when nobody
   * is left to take them over.
   */
  private async handOver(tx: Tx, userId: number): Promise<void> {
    const successors = new Map<string, number | null>();
    const successorOf = async (workspaceId: string) => {
      if (!successors.has(workspaceId)) {
        successors.set(
          workspaceId,
          await findSuccessor(tx, workspaceId, userId),
        );
      }
      return successors.get(workspaceId)!;
    };

    const handOverRows = async (
      rows: Array<{ id: string; workspaceId: string }>,
      give: (id: string, to: number) => Promise<unknown>,
      drop: (id: string) => Promise<unknown>,
    ) => {
      for (const row of rows) {
        const to = await successorOf(row.workspaceId);
        await (to === null ? drop(row.id) : give(row.id, to));
      }
    };
    const byAuthor = {
      where: { authorID: userId },
      select: { id: true, workspaceId: true },
    } as const;

    const shareLinks = await tx.shareLink.findMany({
      where: { createdBy: userId },
      select: { id: true, document: { select: { workspaceId: true } } },
    });
    await handOverRows(
      shareLinks.map((l) => ({
        id: l.id,
        workspaceId: l.document.workspaceId,
      })),
      (id, to) =>
        tx.shareLink.update({ where: { id }, data: { createdBy: to } }),
      (id) => tx.shareLink.delete({ where: { id } }),
    );
    await handOverRows(
      await tx.templateListing.findMany({
        where: { createdBy: userId },
        select: { id: true, workspaceId: true },
      }),
      (id, to) =>
        tx.templateListing.update({ where: { id }, data: { createdBy: to } }),
      (id) => tx.templateListing.delete({ where: { id } }),
    );
    await handOverRows(
      await tx.dataSource.findMany(byAuthor),
      (id, to) =>
        tx.dataSource.update({ where: { id }, data: { authorID: to } }),
      (id) => tx.dataSource.delete({ where: { id } }),
    );
    await handOverRows(
      await tx.bigQuerySource.findMany(byAuthor),
      (id, to) =>
        tx.bigQuerySource.update({ where: { id }, data: { authorID: to } }),
      (id) => tx.bigQuerySource.delete({ where: { id } }),
    );
    await handOverRows(
      await tx.lakehouseSource.findMany(byAuthor),
      (id, to) =>
        tx.lakehouseSource.update({ where: { id }, data: { authorID: to } }),
      (id) => tx.lakehouseSource.delete({ where: { id } }),
    );
  }

  private loadMemberships(
    db: Tx | PrismaService,
    userId: number,
  ): Promise<MembershipForPlan[]> {
    return db.workspaceMember.findMany({
      where: { userId },
      select: {
        role: true,
        workspace: {
          select: {
            id: true,
            name: true,
            slug: true,
            members: {
              select: {
                userId: true,
                role: true,
                user: { select: { kind: true } },
              },
            },
          },
        },
      },
    });
  }
}

/**
 * Who takes over a deleted user's rows in a workspace: its earliest-joined
 * remaining owner, else its earliest-joined remaining person, else nobody.
 */
async function findSuccessor(
  tx: Tx,
  workspaceId: string,
  userId: number,
): Promise<number | null> {
  for (const role of ['owner', undefined]) {
    const member = await tx.workspaceMember.findFirst({
      where: {
        workspaceId,
        userId: { not: userId },
        user: { kind: 'person' },
        ...(role ? { role } : {}),
      },
      orderBy: { joinedAt: 'asc' },
      select: { userId: true },
    });
    if (member) return member.userId;
  }
  return null;
}
