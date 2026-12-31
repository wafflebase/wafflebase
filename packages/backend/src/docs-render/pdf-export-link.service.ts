import { Injectable, Logger } from '@nestjs/common';
import type { OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { pdfLinkEntry } from '../audit/audit-entries';
import { AuditService } from '../audit/audit.service';
import { reviewAccessAllowed } from '../auth/review-login';
import { PrismaService } from '../database/prisma.service';
import { isLiveDocument } from '../document/live-document';
import { publicApiUrl } from '../oauth/oauth-config';
import { randomToken, sha256Hex } from '../oauth/oauth-crypto';

export const PDF_LINK_TTL_MS = 15 * 60 * 1000;
/** A chat client's link preview can use one, so one would be too few. */
export const PDF_LINK_USES = 5;

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
/** `randomToken()`: base64url of 32 bytes. */
const TOKEN = /^[\w-]{43}$/;

export interface LinkedDocument {
  id: string;
  title: string;
  workspaceId: string;
}

/**
 * Links that download a document as a PDF without signing in
 * (docs/design/docs/docs-fillable-forms.md §3). Only the token's hash is
 * stored, and no PDF is.
 *
 * A link gives no more than its maker has: each use checks again that they
 * may read the document. That is also why a review account may make one,
 * unlike a share link (`assertNotReviewAccount`): it cannot outlive them.
 */
@Injectable()
export class PdfExportLinkService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(PdfExportLinkService.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The caller has checked that `userId` may read the document. */
  async create(
    document: LinkedDocument & { type: string },
    userId: number,
  ): Promise<{ url: string; expiresAt: Date }> {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + PDF_LINK_TTL_MS);
    // It opens the document to whoever holds it, so it is not made unrecorded.
    await this.prisma.$transaction(async (tx) => {
      await tx.pdfExportLink.create({
        data: {
          tokenHash: sha256Hex(token),
          documentId: document.id,
          userId,
          expiresAt,
          usesLeft: PDF_LINK_USES,
        },
      });
      await this.audit.record(pdfLinkEntry(document, expiresAt, userId), tx);
    });
    return { url: `${publicApiUrl()}/exports/pdf/${token}`, expiresAt };
  }

  /** The document a link opens, or null when it opens nothing (any more). */
  async peek(token: string): Promise<LinkedDocument | null> {
    if (!TOKEN.test(token)) return null;
    const link = await this.prisma.pdfExportLink.findUnique({
      where: { tokenHash: sha256Hex(token) },
      include: {
        user: {
          select: { authProvider: true, email: true, disabledAt: true },
        },
        document: {
          select: {
            id: true,
            title: true,
            type: true,
            workspaceId: true,
            deletedAt: true,
          },
        },
      },
    });
    if (!link || link.usesLeft <= 0 || link.expiresAt <= new Date()) {
      return null;
    }
    const { user, document } = link;
    if (!isLiveDocument(document) || document.type !== 'doc') return null;
    if (user.disabledAt || !reviewAccessAllowed(user)) return null;
    const member = await this.prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: document.workspaceId,
          userId: link.userId,
        },
      },
      select: { userId: true },
    });
    if (!member) return null;
    return {
      id: document.id,
      title: document.title,
      workspaceId: document.workspaceId,
    };
  }

  /** {@link peek}, and one use of the link. */
  async use(token: string): Promise<LinkedDocument | null> {
    const document = await this.peek(token);
    if (!document) return null;
    // Counted in the database: two downloads at once cannot share a use.
    const { count } = await this.prisma.pdfExportLink.updateMany({
      where: {
        tokenHash: sha256Hex(token),
        usesLeft: { gt: 0 },
        expiresAt: { gt: new Date() },
      },
      data: { usesLeft: { decrement: 1 } },
    });
    return count === 1 ? document : null;
  }

  /** For a use that got no PDF because the server was busy. */
  async giveBack(token: string): Promise<void> {
    await this.prisma.pdfExportLink.updateMany({
      where: {
        tokenHash: sha256Hex(token),
        usesLeft: { lt: PDF_LINK_USES },
      },
      data: { usesLeft: { increment: 1 } },
    });
  }

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.prune().catch((err: unknown) =>
        this.logger.warn(`PDF link prune failed: ${String(err)}`),
      );
    }, PRUNE_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Expiry is checked on use; this only bounds the table. */
  async prune(now = new Date()): Promise<void> {
    await this.prisma.pdfExportLink.deleteMany({
      where: { expiresAt: { lt: now } },
    });
  }
}
