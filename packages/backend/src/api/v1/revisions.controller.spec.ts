import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ApiV1RevisionsController } from './revisions.controller';

const WS = 'ws-1';
const DOC = 'doc-1';
const ME = 7;
const AT = new Date('2026-12-14T00:00:00.000Z');

function harness(type = 'slides') {
  const client = {
    listRevisions: jest.fn().mockResolvedValue([
      {
        id: 'r-2',
        label: 'Launch',
        description: JSON.stringify({ v: 1, by: 3, kind: 'named', note: 'v2' }),
        snapshot: '',
        createdAt: AT,
      },
      {
        id: 'r-1',
        label: 'snapshot-503',
        description: '',
        snapshot: '',
        createdAt: AT,
      },
    ]),
    createRevision: jest.fn(
      (_doc: unknown, label: string, description: string) =>
        Promise.resolve({
          id: `new-${label}`,
          label,
          description,
          snapshot: '',
          createdAt: AT,
        }),
    ),
    restoreRevision: jest.fn().mockResolvedValue(undefined),
  };
  const doc = {};
  const withDocument = jest.fn(
    (
      ...args: [
        id: string,
        cb: (d: typeof doc, c: typeof client) => unknown,
        options?: unknown,
      ]
    ) => Promise.resolve(args[1](doc, client)),
  );
  const documentService = {
    getDocumentOrThrow: jest
      .fn()
      .mockResolvedValue({ id: DOC, workspaceId: WS, type }),
  };
  const controller = new ApiV1RevisionsController(
    documentService as never,
    { withDocument } as never,
  );
  return { controller, client, withDocument };
}

const req = { user: { id: ME, isApiKey: true, scopes: ['write'] } } as never;
/** The same caller, reaching the route with an OAuth token from Claude. */
const viaClaude = {
  user: {
    id: ME,
    isApiKey: true,
    scopes: ['write'],
    oauthGrantId: 'g-1',
    oauthClient: { id: 'client-1', name: 'Claude' },
  },
} as never;
const VIA_CLAUDE = {
  kind: 'oauth',
  clientId: 'client-1',
  clientName: 'Claude',
};

describe('ApiV1RevisionsController', () => {
  it('400s a blob document before opening Yorkie', async () => {
    for (const type of ['pdf', 'image', 'file']) {
      const { controller, withDocument } = harness(type);
      await expect(controller.list(WS, DOC)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(withDocument).not.toHaveBeenCalled();
    }
    await expect(harness('pdf').controller.list(WS, DOC)).rejects.toThrow(
      'Revisions are only available on sheet, doc, slides, note, board and form documents',
    );
  });

  it('opens a form on its own key', async () => {
    const { controller, withDocument } = harness('form');
    await controller.list(WS, DOC);
    expect(withDocument.mock.calls[0][2]).toEqual({
      docKeyPrefix: 'form-',
      syncMode: 'readonly',
    });
  });

  describe('list', () => {
    it('lists newest first on the document’s own key, read-only', async () => {
      const { controller, client, withDocument } = harness('note');
      const res = await controller.list(WS, DOC);
      expect(withDocument.mock.calls[0][2]).toEqual({
        docKeyPrefix: 'note-',
        syncMode: 'readonly',
      });
      expect(client.listRevisions).toHaveBeenCalledWith(
        {},
        { pageSize: 50, offset: 0, isForward: false },
      );
      expect(res.revisions).toEqual([
        {
          id: 'r-2',
          label: 'Launch',
          description: 'v2',
          kind: 'named',
          createdAt: AT.toISOString(),
        },
        {
          id: 'r-1',
          label: 'snapshot-503',
          kind: 'automatic',
          createdAt: AT.toISOString(),
        },
      ]);
    });

    it('pages with ?limit=&offset= and 400s bad values', async () => {
      const { controller, client } = harness();
      await controller.list(WS, DOC, '10', '20');
      expect(client.listRevisions).toHaveBeenCalledWith(
        {},
        { pageSize: 10, offset: 20, isForward: false },
      );
      await expect(controller.list(WS, DOC, '0')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        controller.list(WS, DOC, undefined, '-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('create', () => {
    it('writes the history panel’s named-version description', async () => {
      const { controller, client } = harness('sheet');
      const res = await controller.create(WS, DOC, req, {
        label: ' Before import ',
        description: 'agent run 42',
      });
      const [, label, description] = client.createRevision.mock.calls[0];
      expect(label).toBe('Before import');
      expect(JSON.parse(description)).toEqual({
        v: 1,
        by: ME,
        kind: 'named',
        note: 'agent run 42',
      });
      expect(res).toEqual({
        id: 'new-Before import',
        label: 'Before import',
        description: 'agent run 42',
        kind: 'named',
        createdAt: AT.toISOString(),
      });
    });

    it('defaults the label when none is given', async () => {
      const { controller, client } = harness();
      await controller.create(WS, DOC, req, {});
      expect(client.createRevision.mock.calls[0][1]).toBe('API snapshot');
      expect(JSON.parse(client.createRevision.mock.calls[0][2])).toEqual({
        v: 1,
        by: ME,
        kind: 'named',
      });
    });

    it('names the OAuth app the snapshot came through', async () => {
      const { controller, client } = harness();
      await controller.create(WS, DOC, viaClaude, { label: 'Before edit' });
      expect(JSON.parse(client.createRevision.mock.calls[0][2])).toEqual({
        v: 1,
        by: ME,
        kind: 'named',
        via: VIA_CLAUDE,
      });
    });
  });

  it('caps a long client name in `via`', async () => {
    const { controller, client } = harness();
    const longName = {
      user: {
        id: ME,
        isApiKey: true,
        scopes: ['write'],
        oauthClient: { id: 'client-1', name: 'n'.repeat(1000) },
      },
    } as never;
    await controller.create(WS, DOC, longName, {});
    const meta = JSON.parse(client.createRevision.mock.calls[0][2]) as {
      via: { clientName: string };
    };
    expect(meta.via.clientName).toHaveLength(100);
  });

  describe('restore', () => {
    it('names the OAuth app on the safety revision', async () => {
      const { controller, client } = harness();
      await controller.restore(WS, DOC, 'r-1', viaClaude);
      expect(JSON.parse(client.createRevision.mock.calls[0][2])).toEqual({
        v: 1,
        by: ME,
        kind: 'safety',
        via: VIA_CLAUDE,
      });
    });

    it('takes a safety revision first, then restores, as a write', async () => {
      const { controller, client, withDocument } = harness('board');
      const res = await controller.restore(WS, DOC, 'r-1', req);
      const createOrder = client.createRevision.mock.invocationCallOrder[0];
      const restoreOrder = client.restoreRevision.mock.invocationCallOrder[0];
      expect(createOrder).toBeLessThan(restoreOrder);
      expect(client.createRevision.mock.calls[0][1]).toBe('Before restore');
      expect(JSON.parse(client.createRevision.mock.calls[0][2])).toEqual({
        v: 1,
        by: ME,
        kind: 'safety',
      });
      expect(client.restoreRevision).toHaveBeenCalledWith({}, 'r-1');
      // Not read-only: the restore is noted against the calling key.
      expect(withDocument.mock.calls[0][2]).toEqual({ docKeyPrefix: 'board-' });
      expect(res.restored).toBe('r-1');
      expect(res.safetyRevision).toMatchObject({
        label: 'Before restore',
        kind: 'safety',
      });
    });

    it('404s a malformed id without touching Yorkie', async () => {
      const { controller, withDocument } = harness();
      await expect(
        controller.restore(WS, DOC, '../etc', req),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(withDocument).not.toHaveBeenCalled();
    });

    it('404s an id Yorkie does not know', async () => {
      const { controller, client } = harness();
      client.restoreRevision.mockRejectedValue(
        Object.assign(new Error('revision not found'), { code: 5 }),
      );
      await expect(
        controller.restore(WS, DOC, 'deadbeef', req),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('lets any other failure through', async () => {
      const { controller, client } = harness();
      client.restoreRevision.mockRejectedValue(new Error('unavailable'));
      await expect(
        controller.restore(WS, DOC, 'deadbeef', req),
      ).rejects.toThrow('unavailable');
    });
  });
});
