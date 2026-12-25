import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { extractDocumentLinks } from '../chat/chat-document-refs';
import { ChatDisabledException } from '../chat/chat-enabled';
import { MAX_IMAGE_UPLOAD_BYTES } from '../file/file.constants';
import { ShareUploadDto } from './share.dto';
import { ShareService } from './share.service';

const ORIGIN = 'https://app.example.com';
const WS = 'ws-1';
const USER = 7;
const ME = {
  id: USER,
  username: 'alice',
  email: 'a@example.com',
  isShareToken: true as const,
  shareTokenId: 'tok-1',
};
const DOC_IDS = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
];

const multer = (
  originalname: string,
  mimetype = 'application/octet-stream',
  size = 5,
) =>
  ({
    buffer: Buffer.from('bytes'),
    originalname,
    mimetype,
    size,
  }) as Express.Multer.File;

function channelRow(over: Record<string, unknown> = {}) {
  return {
    id: 'ch-1',
    kind: 'public',
    name: 'general',
    archived: false,
    isMember: true,
    members: [],
    lastMessageAt: null,
    ...over,
  };
}

describe('ShareService', () => {
  let prisma: { chatMessage: { findFirst: jest.Mock } };
  let workspaces: { findAllByUser: jest.Mock };
  let channels: {
    assertWorkspaceMember: jest.Mock;
    list: jest.Mock;
    resolve: jest.Mock;
  };
  let messages: { post: jest.Mock; assertCanPost: jest.Mock };
  let folders: { listByWorkspace: jest.Mock; assertSameWorkspace: jest.Mock };
  let files: { upload: jest.Mock; delete: jest.Mock };
  let documents: {
    createDocument: jest.Mock;
    trashDocuments: jest.Mock;
    purgeTrashedDocuments: jest.Mock;
  };
  /** The `createDocument` input of the `i`th stored file. */
  const created = (i: number): unknown =>
    (documents.createDocument.mock.calls as unknown[][])[i][0];
  let service: ShareService;

  const build = (frontendUrl = ORIGIN) =>
    new ShareService(
      prisma as never,
      workspaces as never,
      channels as never,
      messages as never,
      folders as never,
      files as never,
      documents as never,
      { get: () => frontendUrl } as unknown as ConfigService,
    );

  const upload = (
    dto: Partial<ShareUploadDto>,
    shared: Express.Multer.File[],
  ) => service.upload(USER, WS, shared, dto as ShareUploadDto);

  beforeEach(() => {
    prisma = { chatMessage: { findFirst: jest.fn().mockResolvedValue(null) } };
    workspaces = { findAllByUser: jest.fn().mockResolvedValue([]) };
    channels = {
      assertWorkspaceMember: jest.fn().mockResolvedValue({
        workspaceId: WS,
        role: 'member',
        chatEnabled: true,
      }),
      list: jest.fn().mockResolvedValue([]),
      resolve: jest.fn().mockResolvedValue({
        channel: { id: 'ch-1', kind: 'public' },
        ctx: {
          kind: 'public',
          archived: false,
          isWorkspaceMember: true,
          isChannelMember: true,
        },
      }),
    };
    messages = {
      post: jest
        .fn()
        .mockImplementation(
          (_u, channelId: string, { body }: { body: string }) =>
            Promise.resolve({ id: 'msg-1', channelId, body }),
        ),
      assertCanPost: jest.fn().mockResolvedValue(undefined),
    };
    folders = {
      listByWorkspace: jest.fn().mockResolvedValue([]),
      assertSameWorkspace: jest.fn().mockResolvedValue(undefined),
    };
    let n = 0;
    files = {
      upload: jest
        .fn()
        .mockImplementation((_b, mimeType: string, name: string) =>
          Promise.resolve({
            id: `blob-${n}.${name.split('.').pop()}`,
            size: 5,
            mimeType,
          }),
        ),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    documents = {
      createDocument: jest
        .fn()
        .mockImplementation((data: { title: string; type: string }) =>
          Promise.resolve({ id: DOC_IDS[n++], ...data }),
        ),
      trashDocuments: jest
        .fn()
        .mockImplementation((ids: string[]) => Promise.resolve(ids.length)),
      purgeTrashedDocuments: jest
        .fn()
        .mockImplementation((ids: string[]) => Promise.resolve(ids)),
    };
    service = build();
  });

  describe('me', () => {
    it('answers the token’s user and their workspaces by name', async () => {
      workspaces.findAllByUser.mockResolvedValue([
        { id: 'w2', name: 'Zeta', slug: 'zeta' },
        { id: 'w1', name: 'Acme', slug: 'acme' },
      ]);

      await expect(service.me(ME)).resolves.toEqual({
        user: { id: USER, name: 'alice', email: 'a@example.com' },
        workspaces: [
          { id: 'w1', name: 'Acme' },
          { id: 'w2', name: 'Zeta' },
        ],
      });
      expect(workspaces.findAllByUser).toHaveBeenCalledWith(USER);
    });
  });

  describe('channelsOf', () => {
    it('lists the user’s live channels and DMs, most recent first', async () => {
      channels.list.mockResolvedValue([
        channelRow({
          id: 'a',
          name: 'old',
          lastMessageAt: '2026-01-01T00:00:00.000Z',
        }),
        channelRow({ id: 'b', name: 'quiet' }),
        channelRow({ id: 'c', name: 'archived', archived: true }),
        channelRow({ id: 'd', name: 'not-joined', isMember: false }),
        channelRow({
          id: 'e',
          kind: 'dm',
          name: null,
          lastMessageAt: '2026-06-01T00:00:00.000Z',
          members: [
            { id: USER, username: 'alice' },
            { id: 8, username: 'bob' },
            { id: 9, username: 'carol' },
          ],
        }),
        channelRow({
          id: 'f',
          kind: 'dm',
          name: null,
          members: [{ id: USER, username: 'alice' }],
        }),
      ]);

      await expect(service.channelsOf(USER, WS)).resolves.toEqual([
        {
          id: 'e',
          kind: 'dm',
          name: 'bob, carol',
          lastMessageAt: '2026-06-01T00:00:00.000Z',
        },
        {
          id: 'a',
          kind: 'public',
          name: 'old',
          lastMessageAt: '2026-01-01T00:00:00.000Z',
        },
        { id: 'f', kind: 'dm', name: 'alice', lastMessageAt: null },
        { id: 'b', kind: 'public', name: 'quiet', lastMessageAt: null },
      ]);
      expect(channels.list).toHaveBeenCalledWith(USER, WS);
    });

    it('is empty while the workspace has chat off, so folders still load', async () => {
      channels.list.mockRejectedValue(new ChatDisabledException());
      await expect(service.channelsOf(USER, WS)).resolves.toEqual([]);
    });

    it('is a 404 outside the workspace', async () => {
      channels.list.mockRejectedValue(new NotFoundException());
      await expect(service.channelsOf(USER, WS)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('foldersOf', () => {
    it('lists every folder of a workspace the user belongs to, flat', async () => {
      folders.listByWorkspace.mockResolvedValue([
        {
          id: 'f1',
          name: 'Docs',
          parentId: null,
          authorID: 1,
          createdAt: new Date(),
        },
        {
          id: 'f2',
          name: 'Q1',
          parentId: 'f1',
          authorID: 1,
          createdAt: new Date(),
        },
      ]);

      await expect(service.foldersOf(USER, 'acme')).resolves.toEqual([
        { id: 'f1', name: 'Docs', parentId: null },
        { id: 'f2', name: 'Q1', parentId: 'f1' },
      ]);
      expect(channels.assertWorkspaceMember).toHaveBeenCalledWith(USER, 'acme');
      expect(folders.listByWorkspace).toHaveBeenCalledWith(WS);
    });

    it('refuses a workspace the user is not in', async () => {
      channels.assertWorkspaceMember.mockRejectedValue(
        new NotFoundException('Workspace not found'),
      );
      await expect(service.foldersOf(USER, 'other')).rejects.toThrow(
        NotFoundException,
      );
      expect(folders.listByWorkspace).not.toHaveBeenCalled();
    });
  });

  describe('upload', () => {
    const expectNothingStored = () => {
      expect(files.upload).not.toHaveBeenCalled();
      expect(documents.createDocument).not.toHaveBeenCalled();
      expect(messages.post).not.toHaveBeenCalled();
    };

    it('refuses a workspace the user is not in, before storing anything', async () => {
      channels.assertWorkspaceMember.mockRejectedValue(
        new NotFoundException('Workspace not found'),
      );
      await expect(
        upload({ target: 'folder' }, [multer('a.pdf')]),
      ).rejects.toThrow(NotFoundException);
      expectNothingStored();
    });

    describe('to a folder', () => {
      it('stores each file as a blob document in the folder', async () => {
        const result = await upload({ target: 'folder', folderId: 'f1' }, [
          multer('report.pdf', 'application/pdf'),
          multer('photo.png', 'image/png'),
        ]);

        expect(folders.assertSameWorkspace).toHaveBeenCalledWith('f1', WS);
        expect(documents.createDocument).toHaveBeenCalledTimes(2);
        expect(created(0)).toMatchObject({
          title: 'report.pdf',
          type: 'pdf',
          workspace: { connect: { id: WS } },
          author: { connect: { id: USER } },
          folder: { connect: { id: 'f1' } },
        });
        expect(created(1)).toMatchObject({
          title: 'photo.png',
          type: 'image',
        });
        expect(result).toEqual({
          documents: [
            {
              id: DOC_IDS[0],
              type: 'pdf',
              title: 'report.pdf',
              url: `${ORIGIN}/f/${DOC_IDS[0]}`,
            },
            {
              id: DOC_IDS[1],
              type: 'image',
              title: 'photo.png',
              url: `${ORIGIN}/f/${DOC_IDS[1]}`,
            },
          ],
        });
        expect(messages.post).not.toHaveBeenCalled();
      });

      it('stores an extension-less image as an image, named by its bytes', async () => {
        // A host app's bare `public.image`: no extension, no MIME.
        const bare = {
          ...multer('image'),
          buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
        } as Express.Multer.File;

        await upload({ target: 'folder' }, [bare]);

        expect(files.upload).toHaveBeenCalledWith(
          expect.any(Buffer),
          'image/jpeg',
          'image.jpg',
        );
        expect(created(0)).toMatchObject({ title: 'image.jpg', type: 'image' });
      });

      it('stores at the workspace root without a folderId', async () => {
        await upload({ target: 'folder' }, [multer('notes.txt')]);

        expect(folders.assertSameWorkspace).not.toHaveBeenCalled();
        expect(created(0)).not.toHaveProperty('folder');
        expect(created(0)).toMatchObject({
          type: 'file',
        });
      });

      it('refuses a folder in another workspace, before storing anything', async () => {
        folders.assertSameWorkspace.mockRejectedValue(
          new BadRequestException('Folder must belong to the same workspace'),
        );
        await expect(
          upload({ target: 'folder', folderId: 'f-other' }, [multer('a.pdf')]),
        ).rejects.toThrow('same workspace');
        expectNothingStored();
      });

      it('refuses no files', async () => {
        await expect(upload({ target: 'folder' }, [])).rejects.toThrow(
          BadRequestException,
        );
        expectNothingStored();
      });

      it('refuses a message, which would be dropped', async () => {
        await expect(
          upload({ target: 'folder', text: 'hello' }, [multer('a.pdf')]),
        ).rejects.toThrow(BadRequestException);
        expectNothingStored();
      });
    });

    describe('to a channel', () => {
      it('stores the files at the root and posts the text then each URL', async () => {
        const result = await upload(
          {
            target: 'channel',
            channelId: 'ch-1',
            text: '  look  ',
            clientId: 'c1',
          },
          [multer('a.pdf', 'application/pdf'), multer('b.zip')],
        );

        expect(channels.resolve).toHaveBeenCalledWith(USER, 'ch-1', WS);
        expect(created(0)).not.toHaveProperty('folder');
        const body = `look\n${ORIGIN}/f/${DOC_IDS[0]}\n${ORIGIN}/f/${DOC_IDS[1]}`;
        expect(messages.post).toHaveBeenCalledWith(USER, 'ch-1', {
          body,
          clientId: 'c1',
        });
        expect(result.message).toEqual({ id: 'msg-1', channelId: 'ch-1' });
        expect(result.documents.map((d) => d.id)).toEqual(DOC_IDS);
      });

      it('posts URLs the server resolves into cards', async () => {
        await upload({ target: 'channel', channelId: 'ch-1' }, [
          multer('a.pdf'),
          multer('b.png', 'image/png'),
        ]);

        const [, , { body }] = messages.post.mock.calls[0] as [
          number,
          string,
          { body: string },
        ];
        expect(
          extractDocumentLinks(body, ORIGIN).map((l) => l.documentId),
        ).toEqual(DOC_IDS);
      });

      it('posts root-relative paths when no FRONTEND_URL is set', async () => {
        service = build('');
        await upload({ target: 'channel', channelId: 'ch-1' }, [
          multer('a.pdf'),
        ]);

        expect(messages.post).toHaveBeenCalledWith(USER, 'ch-1', {
          body: `/f/${DOC_IDS[0]}`,
          clientId: expect.any(String) as unknown,
        });
      });

      it('posts text alone, with no files', async () => {
        const result = await upload(
          { target: 'channel', channelId: 'ch-1', text: 'https://example.com' },
          [],
        );

        expect(files.upload).not.toHaveBeenCalled();
        expect(messages.post).toHaveBeenCalledWith(USER, 'ch-1', {
          body: 'https://example.com',
          clientId: expect.any(String) as unknown,
        });
        expect(result).toEqual({
          documents: [],
          message: { id: 'msg-1', channelId: 'ch-1' },
        });
      });

      it('refuses neither text nor files', async () => {
        await expect(
          upload({ target: 'channel', channelId: 'ch-1', text: '   ' }, []),
        ).rejects.toThrow(BadRequestException);
        expectNothingStored();
      });

      it('refuses a missing channelId', async () => {
        await expect(
          upload({ target: 'channel', text: 'hi' }, []),
        ).rejects.toThrow(BadRequestException);
        expectNothingStored();
      });

      it('refuses a folderId: a channel’s files go to the root', async () => {
        await expect(
          upload({ target: 'channel', channelId: 'ch-1', folderId: 'f1' }, [
            multer('a.pdf'),
          ]),
        ).rejects.toThrow(BadRequestException);
        expectNothingStored();
      });

      it('refuses a channel the user cannot read, before storing anything', async () => {
        channels.resolve.mockRejectedValue(
          new NotFoundException('Channel not found'),
        );
        await expect(
          upload({ target: 'channel', channelId: 'private' }, [
            multer('a.pdf'),
          ]),
        ).rejects.toThrow(NotFoundException);
        expectNothingStored();
      });

      it('runs post’s own permission check before storing anything', async () => {
        await upload({ target: 'channel', channelId: 'ch-1' }, [
          multer('a.pdf'),
        ]);

        const resolved = (await channels.resolve.mock.results[0].value) as {
          channel: unknown;
          ctx: unknown;
        };
        expect(messages.assertCanPost).toHaveBeenCalledWith(
          USER,
          resolved.channel,
          resolved.ctx,
        );
        expect(messages.assertCanPost.mock.invocationCallOrder[0]).toBeLessThan(
          files.upload.mock.invocationCallOrder[0],
        );
      });

      it.each([
        ['an archived channel', new ConflictException('Channel is archived')],
        [
          'a DM a block stands in',
          new ForbiddenException("You can't message this person."),
        ],
      ])('refuses %s, before storing anything', async (_label, refusal) => {
        messages.assertCanPost.mockRejectedValue(refusal);
        await expect(
          upload({ target: 'channel', channelId: 'ch-1' }, [multer('a.pdf')]),
        ).rejects.toThrow(refusal);
        expectNothingStored();
      });

      it('removes the stored documents when the post fails', async () => {
        messages.post.mockRejectedValue(
          new BadRequestException('Message body has malformed mentions'),
        );
        await expect(
          upload({ target: 'channel', channelId: 'ch-1', text: 'hi' }, [
            multer('a.pdf'),
            multer('b.png', 'image/png'),
          ]),
        ).rejects.toThrow('malformed mentions');

        expect(documents.trashDocuments).toHaveBeenCalledWith(DOC_IDS, USER);
        expect(documents.purgeTrashedDocuments).toHaveBeenCalledWith(
          DOC_IDS,
          USER,
        );
        expect(files.delete.mock.calls).toEqual([
          ['blob-0.pdf'],
          ['blob-1.png'],
        ]);
      });

      it('keeps the documents when the post failed after its message committed', async () => {
        messages.post.mockRejectedValue(new Error('broadcast failed'));
        const committed = {
          id: 'msg-1',
          channelId: 'ch-1',
          deletedAt: null,
          refs: [{ document: { id: DOC_IDS[0], type: 'pdf', title: 'a.pdf' } }],
        };
        prisma.chatMessage.findFirst.mockResolvedValue(committed);

        await expect(
          upload({ target: 'channel', channelId: 'ch-1' }, [multer('a.pdf')]),
        ).resolves.toMatchObject({
          message: { id: 'msg-1', channelId: 'ch-1' },
        });
        // Keyed by a server-minted clientId when the request sent none.
        const [, , sent] = messages.post.mock.calls[0] as [
          number,
          string,
          { clientId?: string },
        ];
        expect(sent.clientId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
        expect(documents.trashDocuments).not.toHaveBeenCalled();
        expect(files.delete).not.toHaveBeenCalled();
      });

      it('removes its documents when a racing retry posted first', async () => {
        messages.post.mockResolvedValue({
          id: 'msg-0',
          channelId: 'ch-1',
          body: `${ORIGIN}/f/earlier`,
        });
        prisma.chatMessage.findFirst
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({
            id: 'msg-0',
            channelId: 'ch-1',
            deletedAt: null,
            refs: [
              { document: { id: 'earlier', type: 'pdf', title: 'a.pdf' } },
            ],
          });

        await expect(
          upload({ target: 'channel', channelId: 'ch-1', clientId: 'c1' }, [
            multer('a.pdf'),
          ]),
        ).resolves.toEqual({
          documents: [
            {
              id: 'earlier',
              type: 'pdf',
              title: 'a.pdf',
              url: `${ORIGIN}/f/earlier`,
            },
          ],
          message: { id: 'msg-0', channelId: 'ch-1' },
        });
        expect(documents.purgeTrashedDocuments).toHaveBeenCalledWith(
          [DOC_IDS[0]],
          USER,
        );
        expect(files.delete).toHaveBeenCalledWith('blob-0.pdf');
      });

      it('refuses text that leaves no room for the links, before storing anything', async () => {
        await expect(
          upload(
            { target: 'channel', channelId: 'ch-1', text: 'x'.repeat(3_950) },
            [multer('a.pdf')],
          ),
        ).rejects.toThrow('at most 4000');
        expectNothingStored();
      });

      it('answers a send that already landed without storing the files again', async () => {
        prisma.chatMessage.findFirst.mockResolvedValue({
          id: 'msg-0',
          channelId: 'ch-1',
          deletedAt: null,
          refs: [{ document: { id: DOC_IDS[0], type: 'pdf', title: 'a.pdf' } }],
        });

        await expect(
          upload({ target: 'channel', channelId: 'ch-1', clientId: 'c1' }, [
            multer('a.pdf'),
          ]),
        ).resolves.toEqual({
          documents: [
            {
              id: DOC_IDS[0],
              type: 'pdf',
              title: 'a.pdf',
              url: `${ORIGIN}/f/${DOC_IDS[0]}`,
            },
          ],
          message: { id: 'msg-0', channelId: 'ch-1' },
        });
        expect(prisma.chatMessage.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { channelId: 'ch-1', authorId: USER, clientId: 'c1' },
          }),
        );
        expectNothingStored();
      });

      it('refuses a retry of a send that was since deleted', async () => {
        prisma.chatMessage.findFirst.mockResolvedValue({
          id: 'msg-0',
          channelId: 'ch-1',
          deletedAt: new Date(),
          refs: [],
        });
        await expect(
          upload({ target: 'channel', channelId: 'ch-1', clientId: 'c1' }, [
            multer('a.pdf'),
          ]),
        ).rejects.toThrow(ConflictException);
        expectNothingStored();
      });
    });

    it('refuses an image over the image cap before storing any file', async () => {
      await expect(
        upload({ target: 'folder' }, [
          multer('a.pdf'),
          multer(
            'big.png',
            'application/octet-stream',
            MAX_IMAGE_UPLOAD_BYTES + 1,
          ),
        ]),
      ).rejects.toThrow('File too large (max 25 MB)');
      expectNothingStored();
    });

    it('refuses more than ten files', async () => {
      await expect(
        upload(
          { target: 'folder' },
          Array.from({ length: 11 }, (_, i) => multer(`${i}.txt`)),
        ),
      ).rejects.toThrow(BadRequestException);
      expectNothingStored();
    });

    it('removes the documents already stored when a later file fails', async () => {
      documents.createDocument
        .mockImplementationOnce((data: { title: string; type: string }) =>
          Promise.resolve({ id: DOC_IDS[0], ...data }),
        )
        .mockRejectedValueOnce(new Error('db down'));

      await expect(
        upload({ target: 'channel', channelId: 'ch-1' }, [
          multer('a.pdf'),
          multer('b.png', 'image/png'),
          multer('c.txt'),
        ]),
      ).rejects.toThrow('db down');

      expect(files.upload).toHaveBeenCalledTimes(2);
      expect(documents.trashDocuments).toHaveBeenCalledWith([DOC_IDS[0]], USER);
      expect(documents.purgeTrashedDocuments).toHaveBeenCalledWith(
        [DOC_IDS[0]],
        USER,
      );
      // The failed file's own blob (createBlobDocument), then the first's.
      expect(files.delete.mock.calls).toEqual([['blob-0.png'], ['blob-0.pdf']]);
      expect(messages.post).not.toHaveBeenCalled();
    });

    it('still fails with the store’s error when the cleanup fails too', async () => {
      documents.createDocument
        .mockImplementationOnce((data: { title: string; type: string }) =>
          Promise.resolve({ id: DOC_IDS[0], ...data }),
        )
        .mockRejectedValueOnce(new Error('db down'));
      documents.trashDocuments.mockRejectedValue(new Error('still down'));

      await expect(
        upload({ target: 'folder' }, [multer('a.pdf'), multer('b.pdf')]),
      ).rejects.toThrow('db down');
      // Not purged, so its blob is kept: the row still points at it.
      expect(files.delete.mock.calls).toEqual([['blob-0.pdf']]);
    });

    it('reads a spooled file from disk, one at a time', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'share-spec-'));
      try {
        const paths = [join(dir, 'a'), join(dir, 'b')];
        await writeFile(paths[0], 'first');
        await writeFile(paths[1], 'second');
        const spooled = paths.map(
          (path, i) =>
            ({
              path,
              originalname: `${i}.pdf`,
              mimetype: 'application/pdf',
              size: 6,
            }) as Express.Multer.File,
        );

        await upload({ target: 'folder' }, spooled);

        expect(
          files.upload.mock.calls.map(([b]) => (b as Buffer).toString()),
        ).toEqual(['first', 'second']);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it('removes the blob when its document cannot be created', async () => {
      documents.createDocument.mockRejectedValue(new Error('db down'));
      await expect(
        upload({ target: 'folder' }, [multer('a.pdf')]),
      ).rejects.toThrow('db down');
      expect(files.delete).toHaveBeenCalledWith('blob-0.pdf');
    });
  });
});
