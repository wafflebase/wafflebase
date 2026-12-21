import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContentReport, Prisma } from '@prisma/client';
import { ChatChannelService } from '../chat/chat-channel.service';
import { ChatMessageService } from '../chat/chat-message.service';
import { PrismaService } from '../database/prisma.service';
import { LIVE_DOCUMENT } from '../document/live-document';
import { NotificationService } from '../notification/notification.service';
import { ShareLinkService } from '../share-link/share-link.service';
import { ADMIN_IDS_ENV, adminIdsFrom } from '../admin/admin-ids';
import {
  CONTENT_REPORT_REASON_LABELS,
  ContentReportOutcome,
  ContentReportStatus,
  REPORT_QUEUE_LIMIT,
} from './moderation.constants';
import { ContentReportView, ReportContentDto } from './moderation.dto';

/** Where a new report came from, for the bell and the log. */
type ReportedTarget =
  | {
      type: 'chat_message';
      channelId: string;
      messageId: string;
      /** Owners who can read the channel; the caller has checked access. */
      ownerIds: number[];
    }
  | {
      type: 'comment';
      documentId: string;
      commentId: string;
      ownerIds: number[];
    };

const VIEW_INCLUDE = {
  workspace: { select: { id: true, name: true } },
  reporter: { select: { id: true, username: true } },
  targetAuthor: { select: { id: true, username: true } },
} as const;

type ViewRow = ContentReport & {
  workspace: { id: string; name: string };
  reporter: { id: number; username: string } | null;
  targetAuthor: { id: number; username: string } | null;
};

function toView(row: ViewRow): ContentReportView {
  return {
    id: row.id,
    targetType: row.targetType as ContentReportView['targetType'],
    targetId: row.targetId,
    workspace: row.workspace,
    channelId: row.channelId,
    documentId: row.documentId,
    threadId: row.threadId,
    reason: row.reason,
    note: row.note,
    snapshot: row.snapshot,
    status: row.status,
    reporter: row.reporter,
    targetAuthor: row.targetAuthor,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

/**
 * Content reports (docs/design/report-and-block.md): filing one, the
 * reporter's own list, and the moderators' queue. Access to the reported
 * content is checked with the same rules that decide who can read it — chat's
 * `resolve` for a message, workspace membership for a comment — so a report
 * cannot be used to learn that a message exists.
 */
@Injectable()
export class ContentReportService {
  private readonly logger = new Logger(ContentReportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationService,
    private readonly channels: ChatChannelService,
    private readonly messages: ChatMessageService,
    private readonly shareLinks: ShareLinkService,
  ) {}

  /**
   * File a report from a workspace route. A chat message is resolved by id
   * under the caller's channel access; a comment needs its `documentId`,
   * which must be a live document of this workspace.
   */
  async report(
    reporterId: number,
    workspaceIdOrSlug: string,
    dto: ReportContentDto,
  ): Promise<{ id: string; status: string }> {
    if (dto.targetType === 'comment') {
      if (!dto.documentId) {
        throw new BadRequestException('A comment report needs its documentId');
      }
      const { workspaceId } = await this.channels.assertWorkspaceMember(
        reporterId,
        workspaceIdOrSlug,
      );
      return this.reportComment(reporterId, dto.documentId, dto, workspaceId);
    }
    return this.reportMessage(reporterId, workspaceIdOrSlug, dto);
  }

  private async reportMessage(
    reporterId: number,
    workspaceIdOrSlug: string,
    dto: ReportContentDto,
  ): Promise<{ id: string; status: string }> {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: dto.targetId },
      select: {
        id: true,
        channelId: true,
        authorId: true,
        body: true,
        deletedAt: true,
      },
    });
    if (!message || message.deletedAt) {
      throw new NotFoundException('Message not found');
    }
    // 404 for a channel the reporter cannot read, or one in another
    // workspace than the route's: the same answer as a missing message.
    const { channel } = await this.channels.resolve(
      reporterId,
      message.channelId,
      workspaceIdOrSlug,
    );
    if (message.authorId === reporterId) {
      throw new BadRequestException("You can't report your own message");
    }
    // Owners who can read it: every owner for a public channel, the owners
    // inside it otherwise. An owner outside a DM never learns of it.
    const owners = await this.prisma.workspaceMember.findMany({
      where: {
        workspaceId: channel.workspaceId,
        role: 'owner',
        ...(channel.kind === 'public'
          ? {}
          : { user: { chatMemberships: { some: { channelId: channel.id } } } }),
      },
      select: { userId: true },
    });
    return this.file(
      {
        workspaceId: channel.workspaceId,
        reporterId,
        targetType: 'chat_message',
        targetId: message.id,
        channelId: channel.id,
        documentId: null,
        threadId: null,
        targetAuthorId: message.authorId,
        reason: dto.reason,
        note: dto.note?.trim() || null,
        // The stored body, not anything the client sent: the evidence is
        // what was posted, whatever happens to the message afterwards.
        snapshot: message.body,
      },
      {
        type: 'chat_message',
        channelId: channel.id,
        messageId: message.id,
        ownerIds: owners.map((o) => o.userId),
      },
    );
  }

  /**
   * File a report about a comment. The comment lives only in the document's
   * CRDT, so its text and author are the reporter's word; what is checked is
   * that the document is live and the reporter can read it: a member of its
   * workspace, or a signed-in reader holding a live share link to this very
   * document (`shareToken`, from the `/shared/:token` page). A claimed author
   * outside the workspace is dropped rather than trusted.
   */
  async reportComment(
    reporterId: number,
    documentId: string,
    dto: ReportContentDto,
    expectedWorkspaceId?: string,
  ): Promise<{ id: string; status: string }> {
    if (dto.targetType !== 'comment') {
      throw new BadRequestException('Only comments are reported on a document');
    }
    const snapshot = dto.snapshot?.trim();
    if (!snapshot) {
      throw new BadRequestException('A comment report needs its snapshot');
    }
    const document = await this.prisma.document.findFirst({
      where: { id: documentId, ...LIVE_DOCUMENT },
      select: { id: true, workspaceId: true },
    });
    if (
      !document ||
      (expectedWorkspaceId !== undefined &&
        document.workspaceId !== expectedWorkspaceId)
    ) {
      throw new NotFoundException('Document not found');
    }
    const workspaceId = document.workspaceId;
    const members = await this.prisma.workspaceMember.findMany({
      where: {
        workspaceId,
        userId: { in: [reporterId, ...(dto.authorId ? [dto.authorId] : [])] },
      },
      select: { userId: true },
    });
    const memberIds = new Set(members.map((m) => m.userId));
    if (
      !memberIds.has(reporterId) &&
      !(await this.holdsShareLink(dto.shareToken, document.id))
    ) {
      throw new NotFoundException('Document not found');
    }
    if (dto.authorId === reporterId) {
      throw new BadRequestException("You can't report your own comment");
    }
    const authorId =
      dto.authorId !== undefined && memberIds.has(dto.authorId)
        ? dto.authorId
        : null;
    const owners = await this.prisma.workspaceMember.findMany({
      where: { workspaceId, role: 'owner' },
      select: { userId: true },
    });
    return this.file(
      {
        workspaceId,
        reporterId,
        targetType: 'comment',
        targetId: dto.targetId,
        channelId: null,
        documentId: document.id,
        threadId: dto.threadId ?? null,
        targetAuthorId: authorId,
        reason: dto.reason,
        note: dto.note?.trim() || null,
        snapshot,
      },
      {
        type: 'comment',
        documentId: document.id,
        commentId: dto.targetId,
        ownerIds: owners.map((o) => o.userId),
      },
    );
  }

  /**
   * Write the row, once per reporter per item. A re-report updates the
   * reason and note and leaves the status alone, as `TemplateReport` does: a
   * closed report is not reopened by filing it again. Only a new row
   * notifies anyone.
   */
  private async file(
    data: Prisma.ContentReportUncheckedCreateInput & {
      targetType: 'chat_message' | 'comment';
      targetAuthorId: number | null;
    },
    target: ReportedTarget,
  ): Promise<{ id: string; status: string }> {
    const key = {
      reporterId_targetType_targetId: {
        reporterId: data.reporterId,
        targetType: data.targetType,
        targetId: data.targetId,
      },
    };
    let row: ContentReport;
    let created = false;
    const existing = await this.prisma.contentReport.findUnique({ where: key });
    if (existing) {
      row = await this.prisma.contentReport.update({
        where: key,
        data: { reason: data.reason, note: data.note },
      });
    } else {
      try {
        row = await this.prisma.contentReport.create({ data });
        created = true;
      } catch (err) {
        // A double submit raced us to the insert: the other one notifies.
        if (!isUniqueViolation(err)) throw err;
        row = await this.prisma.contentReport.update({
          where: key,
          data: { reason: data.reason, note: data.note },
        });
      }
    }
    if (created) await this.announce(row, target);
    return { id: row.id, status: row.status };
  }

  /**
   * Tell whoever acts on a new report. Owners who can see the item and the
   * moderators each get a bell row (and a push), and the log gets a line so
   * an operator without a moderator configured still has a trail. A failure
   * here is logged, never thrown: the report is filed, and failing the
   * request would invite a retry that changes nothing.
   */
  private async announce(
    row: ContentReport,
    target: ReportedTarget,
  ): Promise<void> {
    const reasonLabel =
      CONTENT_REPORT_REASON_LABELS[
        row.reason as keyof typeof CONTENT_REPORT_REASON_LABELS
      ] ?? row.reason;
    const moderators = adminIdsFrom(this.config);
    this.logger.warn(
      `content report ${row.id}: ${row.targetType} ${row.targetId} in ` +
        `workspace ${row.workspaceId}, reason ${row.reason}`,
    );
    if (moderators.size === 0) {
      this.logger.error(
        `content report ${row.id} has no admin to review it: set ` +
          ADMIN_IDS_ENV,
      );
    }
    try {
      const skip = new Set([row.reporterId, row.targetAuthorId]);
      await this.notifications.createContentReported({
        workspaceId: row.workspaceId,
        recipientIds: target.ownerIds.filter((id) => !skip.has(id)),
        target:
          target.type === 'chat_message'
            ? {
                type: 'chat_message',
                channelId: target.channelId,
                messageId: target.messageId,
              }
            : {
                type: 'comment',
                documentId: target.documentId,
                commentId: target.commentId,
              },
        reasonLabel,
      });
      await this.notifications.createContentReportQueued({
        moderatorIds: [...moderators],
        reportId: row.id,
        workspaceId: row.workspaceId,
        documentId: row.documentId,
        reporterId: row.reporterId,
        reasonLabel,
      });
    } catch (err) {
      this.logger.warn(
        `content report ${row.id} notify failed: ${String(err)}`,
      );
    }
  }

  /** Whether `token` is a live share link to `documentId`. */
  private async holdsShareLink(
    token: string | undefined,
    documentId: string,
  ): Promise<boolean> {
    if (!token) return false;
    try {
      const link = await this.shareLinks.findByToken(token);
      return link.documentId === documentId;
    } catch {
      // Unknown, expired or trashed: the same as no link at all.
      return false;
    }
  }

  /**
   * The comments the caller reported in one document, so every surface that
   * shows its comments (an editor, or a share link) can hide them. Only the
   * caller's own rows, so it needs no access check of its own: it can say
   * nothing about a document the caller has not already reported in. Chat
   * needs no such list: `reportedByMe` rides on each message.
   */
  async mine(
    reporterId: number,
    documentId: string,
  ): Promise<{ targets: Array<{ targetType: string; targetId: string }> }> {
    const rows = await this.prisma.contentReport.findMany({
      where: { reporterId, documentId, targetType: 'comment' },
      select: { targetType: true, targetId: true },
    });
    return { targets: rows };
  }

  /** How many reports wait in the queue, for the admin menu's count. */
  countOpen(): Promise<number> {
    return this.prisma.contentReport.count({ where: { status: 'open' } });
  }

  /**
   * The moderators' queue. Open reports oldest first — it is a queue, so the
   * longest wait is the next decision; closed ones newest first, as history.
   */
  async list(
    status: ContentReportStatus = 'open',
  ): Promise<ContentReportView[]> {
    const rows = await this.prisma.contentReport.findMany({
      where: { status },
      orderBy:
        status === 'open'
          ? [{ createdAt: 'asc' }, { id: 'asc' }]
          : [{ resolvedAt: 'desc' }, { id: 'asc' }],
      take: REPORT_QUEUE_LIMIT,
      include: VIEW_INCLUDE,
    });
    return rows.map(toView);
  }

  /**
   * Close a report. `removeContent` also deletes a reported chat message.
   *
   * With `removeContent` the delete goes first and closes this report, and
   * every other open one about the message, inside the delete's own
   * transaction (`ChatMessageService.removeAsModerator`). So a failed delete
   * leaves the report open for a retry from the queue, never a report marked
   * actioned over a message that is still visible. Only when the message was
   * already gone is the report closed here.
   *
   * Closing a report that is no longer open is a 404, like the template
   * queue's.
   */
  async resolve(
    reportId: string,
    moderatorId: number,
    outcome: ContentReportOutcome,
    note?: string,
    removeContent?: boolean,
  ): Promise<{ resolved: true }> {
    const report = await this.prisma.contentReport.findUnique({
      where: { id: reportId },
      select: { targetType: true, targetId: true, status: true },
    });
    if (!report || report.status !== 'open') {
      throw new NotFoundException('Report not found');
    }
    if (removeContent && report.targetType !== 'chat_message') {
      throw new BadRequestException(
        'Only a chat message can be removed from the queue; remove a comment in its document',
      );
    }
    const resolutionNote = note?.trim() || null;
    if (removeContent) {
      const removed = await this.messages.removeAsModerator(
        report.targetId,
        moderatorId,
        resolutionNote,
      );
      if (removed) return { resolved: true };
    }
    const { count } = await this.prisma.contentReport.updateMany({
      where: { id: reportId, status: 'open' },
      data: {
        status: removeContent ? 'actioned' : outcome,
        resolvedBy: moderatorId,
        resolvedAt: new Date(),
        resolutionNote:
          resolutionNote ?? (removeContent ? 'Message already deleted' : null),
      },
    });
    if (count === 0) throw new NotFoundException('Report not found');
    return { resolved: true };
  }
}
