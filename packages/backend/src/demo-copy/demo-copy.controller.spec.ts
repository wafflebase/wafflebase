import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthenticatedRequest } from '../auth/auth.types';
import { DocumentCopyService } from '../document/document-copy.service';
import { ShareLinkService } from '../share-link/share-link.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { DemoCopyController } from './demo-copy.controller';

const USER = 7;
const STRANGER = 8;

function requestFor(userId: number) {
  return { user: { id: String(userId) } } as unknown as AuthenticatedRequest;
}

describe('DemoCopyController', () => {
  const source = {
    id: 'demo-doc',
    title: 'Quarterly plan',
    workspaceId: 'demo-ws',
    deletedAt: null,
  };
  const created = {
    id: 'new-doc',
    title: 'Quarterly plan',
    thumbnailSmId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.webp',
    thumbnailLgId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.webp',
    thumbnailHash: 'hash',
    thumbnailAt: new Date('2026-12-13T00:00:00Z'),
  };

  let controller: DemoCopyController;
  let workspaceService: { assertMember: jest.Mock };
  let shareLinkService: { findByToken: jest.Mock };
  let documentCopyService: { copy: jest.Mock };

  beforeEach(() => {
    const env: Record<string, string> = {
      WAFFLEBASE_DEMO_RESET_TARGETS: 'demo-sheet:rev1',
      WAFFLEBASE_DEMO_COPY_TOKENS: 'demo-board',
    };
    const config = { get: jest.fn((key: string) => env[key]) };
    workspaceService = {
      assertMember: jest.fn((_ws: string, userId: number) =>
        userId === USER
          ? Promise.resolve({ workspaceId: 'ws-uuid', userId, role: 'owner' })
          : Promise.reject(
              new ForbiddenException('Not a member of this workspace'),
            ),
      ),
    };
    shareLinkService = {
      findByToken: jest.fn().mockResolvedValue({ document: source }),
    };
    documentCopyService = { copy: jest.fn().mockResolvedValue(created) };
    controller = new DemoCopyController(
      config as unknown as ConfigService,
      workspaceService as unknown as WorkspaceService,
      shareLinkService as unknown as ShareLinkService,
      documentCopyService as unknown as DocumentCopyService,
    );
  });

  it('copies an allowed demo into the member workspace at its root', async () => {
    const result = await controller.copy(requestFor(USER), {
      token: 'demo-sheet',
      workspaceId: 'my-slug',
    });

    // Serialized like every other document response: the public preview
    // fields, never the internal blob ids.
    expect(result).toEqual({
      id: 'new-doc',
      title: 'Quarterly plan',
      thumbnailVersion: '2026-12-13T00:00:00.000Z',
      thumbnailHash: 'hash',
      shareCardKey: null,
    });
    expect(workspaceService.assertMember).toHaveBeenCalledWith('my-slug', USER);
    expect(shareLinkService.findByToken).toHaveBeenCalledWith('demo-sheet');
    expect(documentCopyService.copy).toHaveBeenCalledWith(source, USER, {
      workspaceId: 'ws-uuid',
      folderId: null,
      title: 'Quarterly plan',
    });
  });

  it('accepts a token listed only in WAFFLEBASE_DEMO_COPY_TOKENS', async () => {
    await controller.copy(requestFor(USER), {
      token: 'demo-board',
      workspaceId: 'ws',
    });
    expect(documentCopyService.copy).toHaveBeenCalled();
  });

  it('answers 404 for a token outside the allow-list without reading links', async () => {
    await expect(
      controller.copy(requestFor(USER), {
        token: 'someone-elses-link',
        workspaceId: 'ws',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(workspaceService.assertMember).not.toHaveBeenCalled();
    expect(shareLinkService.findByToken).not.toHaveBeenCalled();
    expect(documentCopyService.copy).not.toHaveBeenCalled();
  });

  it('rejects a non-member before reading the demo or copying', async () => {
    await expect(
      controller.copy(requestFor(STRANGER), {
        token: 'demo-sheet',
        workspaceId: 'not-mine',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(shareLinkService.findByToken).not.toHaveBeenCalled();
    expect(documentCopyService.copy).not.toHaveBeenCalled();
  });

  it('answers 404 when the demo link is missing or its document trashed', async () => {
    shareLinkService.findByToken.mockRejectedValue(
      new NotFoundException('Share link not found'),
    );
    await expect(
      controller.copy(requestFor(USER), {
        token: 'demo-sheet',
        workspaceId: 'ws',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(documentCopyService.copy).not.toHaveBeenCalled();
  });

  it('propagates a copy failure', async () => {
    documentCopyService.copy.mockRejectedValue(new Error('yorkie down'));
    await expect(
      controller.copy(requestFor(USER), {
        token: 'demo-sheet',
        workspaceId: 'ws',
      }),
    ).rejects.toThrow('yorkie down');
  });
});
