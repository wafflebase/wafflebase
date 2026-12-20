import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  GoneException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from 'src/database/prisma.service';
import { isDocumentManager } from '../document/document-access';
import { assertNotReviewAccount } from '../auth/review-login';
import { isLiveDocument, LIVE_DOCUMENT } from '../document/live-document';

const SHARE_LINK_ROLES = ['viewer', 'editor'] as const;
type ShareLinkRole = (typeof SHARE_LINK_ROLES)[number];

/**
 * The caller's authority over a document's share links, resolved once so
 * create / list / delete share the same source of truth.
 *
 * `isManager` (workspace owner or document author) is the single privilege
 * tier that today governs both minting editor links and revoking links the
 * caller did not create — see docs/design/sharing.md. Plain members have
 * document access (guaranteed by `resolveCapability` throwing otherwise) but
 * are not managers.
 */
interface ShareCapability {
  isManager: boolean;
}

@Injectable()
export class ShareLinkService {
  constructor(private prisma: PrismaService) {}

  /**
   * Resolve the caller's share-link authority for a document, throwing if the
   * caller has no access at all (neither a workspace member nor the author).
   *
   * Access follows the workspace model (see docs/design/sharing.md): every
   * workspace member has `rw` on the document, so any member may create viewer
   * links; only the workspace owner or the document author (`isManager`) may
   * create editor links or manage links they did not create.
   *
   * Queries `workspaceMember` directly rather than via `WorkspaceService`: we
   * pass the already-canonical `doc.workspaceId` (no slug resolution needed)
   * and require a non-throwing lookup so the author-but-not-member case still
   * resolves — neither of which `assertMember` provides.
   */
  private async resolveCapability(
    documentId: string,
    userId: number,
  ): Promise<ShareCapability> {
    // A trashed document's links can be neither minted nor listed: the
    // document answers 404 everywhere until it is restored.
    const doc = await this.prisma.document.findUnique({
      where: { id: documentId, ...LIVE_DOCUMENT },
    });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }

    const membership = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: doc.workspaceId, userId } },
    });

    const isAuthor = doc.authorID === userId;
    if (membership === null && !isAuthor) {
      throw new ForbiddenException('You do not have access to this document');
    }

    return {
      isManager: isDocumentManager(membership?.role, doc.authorID, userId),
    };
  }

  async create(
    documentId: string,
    role: string,
    createdBy: number,
    expiresAt: Date | null,
  ) {
    if (!SHARE_LINK_ROLES.includes(role as ShareLinkRole)) {
      throw new BadRequestException(
        `Invalid share link role: ${role}. Expected 'viewer' or 'editor'.`,
      );
    }

    // Access is enforced here; a plain member reaching this point may create
    // viewer links, but only a manager may mint an editor (write) link.
    const { isManager } = await this.resolveCapability(documentId, createdBy);
    if (role === 'editor' && !isManager) {
      throw new ForbiddenException(
        'Only the workspace owner or document owner can create editor links',
      );
    }

    // The one place every link is minted (Share dialog, template publish),
    // so the one place a temporary review account is refused a link that
    // would outlive it.
    const creator = await this.prisma.user.findUnique({
      where: { id: createdBy },
      select: { authProvider: true },
    });
    assertNotReviewAccount(creator ?? undefined, 'share links');

    return this.prisma.shareLink.create({
      data: {
        role,
        documentId,
        createdBy,
        expiresAt,
      },
    });
  }

  async findByToken(token: string) {
    const link = await this.prisma.shareLink.findUnique({
      where: { token },
      include: { document: true },
    });

    // A link to a trashed document resolves exactly like a link that never
    // existed. This is the one choke point every share-token path goes
    // through (share page, file / image serving, the Yorkie auth webhook,
    // analytics beacons), so the trash closes all of them here. The link row
    // itself survives, so restoring the document revives its links.
    if (!link || !isLiveDocument(link.document)) {
      throw new NotFoundException('Share link not found');
    }

    if (link.expiresAt && link.expiresAt < new Date()) {
      throw new GoneException('Share link has expired');
    }

    return link;
  }

  async findByDocument(documentId: string, userId: number) {
    const { isManager } = await this.resolveCapability(documentId, userId);

    const links = await this.prisma.shareLink.findMany({
      where: { documentId },
      orderBy: { createdAt: 'desc' },
    });

    // A non-manager must not be handed an editor token they did not create
    // (they could copy and redistribute it, escalating anonymous write access
    // they were never allowed to grant). Their own editor links stay visible
    // so a demoted ex-manager can still find and revoke live links they minted.
    const visible = isManager
      ? links
      : links.filter(
          (link) => link.role !== 'editor' || link.createdBy === userId,
        );

    return {
      links: visible.map((link) => ({
        ...link,
        canDelete: isManager || link.createdBy === userId,
      })),
      permissions: {
        canCreateEditorLink: isManager,
      },
    };
  }

  async delete(id: string, userId: number) {
    const link = await this.prisma.shareLink.findUnique({
      where: { id },
    });
    if (!link) {
      throw new NotFoundException('Share link not found');
    }

    // A link's creator may always revoke it, even after leaving the workspace.
    if (link.createdBy === userId) {
      return this.prisma.shareLink.delete({ where: { id } });
    }

    const { isManager } = await this.resolveCapability(link.documentId, userId);
    if (!isManager) {
      throw new ForbiddenException(
        'You can only revoke share links you created',
      );
    }

    return this.prisma.shareLink.delete({
      where: { id },
    });
  }

  /**
   * Delete, in one statement, the links among `ids` whose document lives in
   * `workspaceId`; ids already gone or from another workspace are skipped.
   * Only the workspace owner may; anyone else gets the 404 an unknown
   * workspace gets (the Sharing tab's own gate). Trashed documents' links
   * are skipped, as `delete` refuses them: the document answers 404 until it
   * is restored.
   */
  async revokeInWorkspace(
    workspaceId: string,
    ids: string[],
    userId: number,
  ): Promise<{ revoked: number }> {
    // Fail closed: Prisma drops an `in: undefined` filter, which would turn
    // the deleteMany below into "every link in the workspace". The DTO
    // already refuses this; the service must not rely on it.
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new BadRequestException('ids must be a non-empty array');
    }

    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });
    if (member?.role !== 'owner') {
      throw new NotFoundException('Workspace not found');
    }

    const { count } = await this.prisma.shareLink.deleteMany({
      where: { id: { in: ids }, document: { workspaceId, ...LIVE_DOCUMENT } },
    });
    return { revoked: count };
  }
}
