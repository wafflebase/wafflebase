import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import { fakeAudit } from '../../test/helpers/fake-audit';
import { PrismaService } from 'src/database/prisma.service';
import { LIVE_DOCUMENT } from '../document/live-document';
import { ShareLinkService } from './share-link.service';

const DOC_ID = 'doc-1';
const WS_ID = 'ws-1';
const AUTHOR_ID = 1;
const OWNER_ID = 2;
const MEMBER_ID = 3;
const OUTSIDER_ID = 4;

function createMockPrisma() {
  return {
    document: {
      findUnique: jest.fn(),
    },
    workspaceMember: {
      findUnique: jest.fn(),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue({ authProvider: 'github' }),
    },
    shareLink: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
}

describe('ShareLinkService', () => {
  let service: ShareLinkService;
  let prisma: ReturnType<typeof createMockPrisma>;
  let audit: ReturnType<typeof fakeAudit>;

  beforeEach(() => {
    prisma = createMockPrisma();
    audit = fakeAudit();
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    service = new ShareLinkService(
      prisma as unknown as PrismaService,
      audit.audit,
    );
    // Document authored by AUTHOR_ID, living in workspace WS_ID.
    prisma.document.findUnique.mockResolvedValue({
      id: DOC_ID,
      workspaceId: WS_ID,
      authorID: AUTHOR_ID,
    });
    prisma.shareLink.create.mockImplementation(({ data }: any) => ({
      id: 'link-1',
      token: 'tok',
      ...data,
    }));
  });

  afterEach(() => jest.restoreAllMocks());

  /** Wire the membership lookup for a given caller. */
  function asMember(role: 'owner' | 'member' | null) {
    prisma.workspaceMember.findUnique.mockResolvedValue(
      role ? { role, userId: 0, workspaceId: WS_ID } : null,
    );
  }

  describe('create', () => {
    it('rejects an unknown role before any lookup', async () => {
      await expect(
        service.create(DOC_ID, 'commenter', OWNER_ID, null),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws NotFound when the document is missing', async () => {
      prisma.document.findUnique.mockResolvedValue(null);
      await expect(
        service.create(DOC_ID, 'viewer', AUTHOR_ID, null),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lets a workspace owner (not author) create an editor link', async () => {
      asMember('owner');
      await expect(
        service.create(DOC_ID, 'editor', OWNER_ID, null),
      ).resolves.toMatchObject({ role: 'editor', documentId: DOC_ID });
    });

    it('lets the document author create an editor link even without membership', async () => {
      asMember(null);
      await expect(
        service.create(DOC_ID, 'editor', AUTHOR_ID, null),
      ).resolves.toMatchObject({ role: 'editor' });
    });

    // Every path that mints a link (the Share dialog, template publishing)
    // comes through here, so this is where a temporary review account
    // (auth/review-login.ts) is refused a credential that would outlive it.
    it('refuses a review account on every path', async () => {
      asMember('owner');
      prisma.user.findUnique.mockResolvedValueOnce({ authProvider: 'review' });
      await expect(
        service.create(DOC_ID, 'viewer', OWNER_ID, null),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.shareLink.create).not.toHaveBeenCalled();
    });

    it('lets a plain member create a viewer link', async () => {
      asMember('member');
      await expect(
        service.create(DOC_ID, 'viewer', MEMBER_ID, null),
      ).resolves.toMatchObject({ role: 'viewer' });
    });

    it('forbids a plain member from creating an editor link', async () => {
      asMember('member');
      await expect(
        service.create(DOC_ID, 'editor', MEMBER_ID, null),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('forbids a non-member from creating any link', async () => {
      asMember(null);
      await expect(
        service.create(DOC_ID, 'viewer', OUTSIDER_ID, null),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('findByDocument', () => {
    const OWNER_EDITOR = {
      id: 'l-editor',
      role: 'editor',
      createdBy: OWNER_ID,
    };
    const MEMBER_VIEWER = {
      id: 'l-viewer',
      role: 'viewer',
      createdBy: MEMBER_ID,
    };

    it('hides editor links from a plain member and flags no editor rights', async () => {
      asMember('member');
      prisma.shareLink.findMany.mockResolvedValue([
        OWNER_EDITOR,
        MEMBER_VIEWER,
      ]);
      const result = await service.findByDocument(DOC_ID, MEMBER_ID);
      // The owner's editor link is filtered out; only the member's viewer link remains.
      expect(result.links.map((l) => l.id)).toEqual(['l-viewer']);
      expect(result.permissions).toEqual({ canCreateEditorLink: false });
    });

    it("keeps a non-manager's own editor link visible (demoted ex-manager)", async () => {
      // MEMBER_ID minted this editor link while still an owner, then was demoted.
      const ownEditor = {
        id: 'l-own-editor',
        role: 'editor',
        createdBy: MEMBER_ID,
      };
      asMember('member');
      prisma.shareLink.findMany.mockResolvedValue([OWNER_EDITOR, ownEditor]);
      const result = await service.findByDocument(DOC_ID, MEMBER_ID);
      // Someone else's editor link is hidden; their own stays so they can revoke it.
      expect(result.links.map((l) => l.id)).toEqual(['l-own-editor']);
      expect(result.links[0].canDelete).toBe(true);
    });

    it('marks a member as able to delete only their own links', async () => {
      asMember('member');
      prisma.shareLink.findMany.mockResolvedValue([
        MEMBER_VIEWER,
        { id: 'other', role: 'viewer', createdBy: OUTSIDER_ID },
      ]);
      const result = await service.findByDocument(DOC_ID, MEMBER_ID);
      const byId = Object.fromEntries(
        result.links.map((l) => [l.id, l.canDelete]),
      );
      expect(byId).toEqual({ 'l-viewer': true, other: false });
    });

    it('gives the owner every link with full delete + editor rights', async () => {
      asMember('owner');
      prisma.shareLink.findMany.mockResolvedValue([
        OWNER_EDITOR,
        MEMBER_VIEWER,
      ]);
      const result = await service.findByDocument(DOC_ID, OWNER_ID);
      expect(result.links.map((l) => l.id)).toEqual(['l-editor', 'l-viewer']);
      expect(result.links.every((l) => l.canDelete)).toBe(true);
      expect(result.permissions).toEqual({ canCreateEditorLink: true });
    });

    it('forbids a non-member from listing links', async () => {
      asMember(null);
      await expect(
        service.findByDocument(DOC_ID, OUTSIDER_ID),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('delete', () => {
    beforeEach(() => {
      prisma.shareLink.findUnique.mockResolvedValue({
        id: 'link-1',
        documentId: DOC_ID,
        createdBy: MEMBER_ID,
        token: 'tok',
        role: 'editor',
        expiresAt: null,
        document: { id: DOC_ID, title: 'Plan', workspaceId: WS_ID },
      });
      prisma.shareLink.delete.mockResolvedValue({ id: 'link-1' });
    });

    it('lets the owner revoke a link created by someone else', async () => {
      asMember('owner');
      await expect(service.delete('link-1', OWNER_ID)).resolves.toMatchObject({
        id: 'link-1',
      });
    });

    it('lets a member revoke their own link', async () => {
      asMember('member');
      await expect(service.delete('link-1', MEMBER_ID)).resolves.toMatchObject({
        id: 'link-1',
      });
    });

    it('lets the creator revoke their own link even after losing access', async () => {
      asMember(null); // creator was removed from the workspace
      await expect(service.delete('link-1', MEMBER_ID)).resolves.toMatchObject({
        id: 'link-1',
      });
      // The access lookup is skipped entirely for the creator.
      expect(prisma.workspaceMember.findUnique).not.toHaveBeenCalled();
    });

    it('audits the revocation, without the token', async () => {
      asMember('owner');
      await service.delete('link-1', OWNER_ID);
      expect(audit.entries).toEqual([
        expect.objectContaining({
          action: 'share_link.revoked',
          actorUserId: OWNER_ID,
          workspaceId: WS_ID,
          targetId: 'link-1',
          targetName: 'Plan',
          metadata: expect.objectContaining({
            role: 'editor',
            documentId: DOC_ID,
          }),
        }),
      ]);
      expect(JSON.stringify(audit.entries)).not.toContain('tok');
    });

    it("forbids a member from revoking another member's link", async () => {
      asMember('member');
      await expect(
        service.delete('link-1', OUTSIDER_ID + 100),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('findByToken', () => {
    it('throws Gone for an expired link', async () => {
      prisma.shareLink.findUnique.mockResolvedValue({
        id: 'link-1',
        expiresAt: new Date(Date.now() - 1000),
        document: {},
      });
      await expect(service.findByToken('tok')).rejects.toBeInstanceOf(
        GoneException,
      );
    });

    it('returns a live link with its document', async () => {
      const link = {
        id: 'link-1',
        documentId: DOC_ID,
        expiresAt: null,
        document: { id: DOC_ID, deletedAt: null },
      };
      prisma.shareLink.findUnique.mockResolvedValue(link);
      await expect(service.findByToken('tok')).resolves.toBe(link);
    });

    // The trash closes every share-token path at this one choke point: the
    // share page, file/image serving, the Yorkie auth webhook and analytics.
    it('answers 404 for a link to a trashed document, even unexpired', async () => {
      prisma.shareLink.findUnique.mockResolvedValue({
        id: 'link-1',
        documentId: DOC_ID,
        expiresAt: null,
        document: { id: DOC_ID, deletedAt: new Date() },
      });
      await expect(service.findByToken('tok')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('trashed documents', () => {
    it('reads the document live-only when resolving capability', async () => {
      prisma.document.findUnique.mockResolvedValue(null);
      await expect(
        service.create(DOC_ID, 'viewer', OWNER_ID, null),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.document.findUnique).toHaveBeenCalledWith({
        where: { id: DOC_ID, deletedAt: null },
      });
      expect(prisma.shareLink.create).not.toHaveBeenCalled();
    });
  });

  describe('revokeInWorkspace', () => {
    const IDS = ['l-1', 'l-2', 'l-3'];

    it('refuses a missing or empty id list before touching the database', async () => {
      asMember('owner');
      for (const ids of [undefined, []] as unknown as string[][]) {
        await expect(
          service.revokeInWorkspace(WS_ID, ids, OWNER_ID),
        ).rejects.toThrow(BadRequestException);
      }
      expect(prisma.shareLink.deleteMany).not.toHaveBeenCalled();
    });

    it('lets the owner revoke, scoped to the workspace, and counts', async () => {
      asMember('owner');
      prisma.shareLink.deleteMany.mockResolvedValue({ count: 2 });
      prisma.shareLink.findMany.mockResolvedValue(
        ['l-1', 'l-2'].map((id) => ({
          id,
          role: 'viewer',
          expiresAt: null,
          document: { id: DOC_ID, title: 'Plan', workspaceId: WS_ID },
        })),
      );
      await expect(
        service.revokeInWorkspace(WS_ID, IDS, OWNER_ID),
      ).resolves.toEqual({ revoked: 2 });
      expect(prisma.workspaceMember.findUnique).toHaveBeenCalledWith({
        where: { workspaceId_userId: { workspaceId: WS_ID, userId: OWNER_ID } },
        select: { role: true },
      });
      expect(audit.entries.map((e) => e.targetId)).toEqual(['l-1', 'l-2']);
      expect(audit.inTx).toEqual([true, true]);
      // One statement; ids from another workspace simply do not match.
      expect(prisma.shareLink.deleteMany).toHaveBeenCalledTimes(1);
      expect(prisma.shareLink.deleteMany).toHaveBeenCalledWith({
        where: {
          id: { in: IDS },
          document: { workspaceId: WS_ID, ...LIVE_DOCUMENT },
        },
      });
    });

    it('answers 404 to a plain member', async () => {
      asMember('member');
      await expect(
        service.revokeInWorkspace(WS_ID, IDS, MEMBER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.shareLink.deleteMany).not.toHaveBeenCalled();
    });

    it('answers 404 to a non-member', async () => {
      asMember(null);
      await expect(
        service.revokeInWorkspace(WS_ID, IDS, OUTSIDER_ID),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.shareLink.deleteMany).not.toHaveBeenCalled();
    });
  });
});
