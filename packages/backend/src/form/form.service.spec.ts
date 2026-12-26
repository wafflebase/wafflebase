import { BadRequestException } from '@nestjs/common';
import type { FormQuestion } from '@wafflebase/core/forms';
import {
  createSpreadsheetDocument,
  createWorksheetCellKey,
  type SpreadsheetDocument,
  storedAxisOrder,
} from '@wafflebase/sheets';
import { FormService } from './form.service';
import { formTabMeta } from './form-sheet';

const WS = 'ws-1';
const FORM = 'form-1';

const NAME: FormQuestion = {
  id: 'qname',
  kind: 'question',
  type: 'short',
  title: 'Name',
  required: true,
};
const DRAFT = {
  title: 'Intake',
  description: '',
  items: [NAME],
  theme: { preset: 'denim' },
  settings: { audience: 'link', accepting: false },
};

describe('FormService', () => {
  let documents: Record<
    string,
    { id: string; type: string; title: string; folderId: string | null }
  >;
  let roots: Record<string, unknown>;
  let prisma: {
    formPublication: {
      findUnique: jest.Mock;
      upsert: jest.Mock;
      updateMany: jest.Mock;
      update: jest.Mock;
    };
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    formLink: { findUnique: jest.Mock; upsert: jest.Mock };
    formSubmission: { count: jest.Mock };
    user: { findUnique: jest.Mock };
  };
  let documentService: {
    getDocumentOrThrow: jest.Mock;
    createDocument: jest.Mock;
  };
  let yorkie: { withDocument: jest.Mock };
  let service: FormService;

  beforeEach(() => {
    documents = {
      [FORM]: { id: FORM, type: 'form', title: 'Intake', folderId: 'folder-1' },
      'sheet-x': {
        id: 'sheet-x',
        type: 'sheet',
        title: 'Existing',
        folderId: null,
      },
      'doc-x': { id: 'doc-x', type: 'doc', title: 'Doc', folderId: null },
    };
    roots = {
      [FORM]: structuredClone(DRAFT),
      'sheet-x': createSpreadsheetDocument(),
    };
    prisma = {
      formPublication: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(prisma)),
      $queryRaw: jest.fn().mockResolvedValue([]),
      formLink: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
      },
      formSubmission: { count: jest.fn().mockResolvedValue(0) },
      user: { findUnique: jest.fn().mockResolvedValue({ locale: null }) },
    };
    documentService = {
      getDocumentOrThrow: jest.fn(({ id }: { id: string }) =>
        Promise.resolve(documents[id]),
      ),
      createDocument: jest.fn(() => {
        const created = {
          id: 'sheet-new',
          type: 'sheet',
          title: 'x',
          folderId: 'folder-1',
        };
        documents[created.id] = created;
        return Promise.resolve(created);
      }),
    };
    yorkie = {
      withDocument: jest.fn(
        (
          id: string,
          cb: (doc: unknown) => unknown,
          options?: { initialRoot?: unknown },
        ) => {
          roots[id] ??= options?.initialRoot ?? {};
          const doc = {
            getRoot: () => roots[id],
            update: (fn: (r: unknown) => void) => fn(roots[id]),
            getDocSize: () => ({
              live: { data: 1000, meta: 200 },
              gc: { data: 30, meta: 4 },
            }),
          };
          return Promise.resolve(cb(doc));
        },
      ),
    };
    service = new FormService(
      prisma as never,
      documentService as never,
      yorkie as never,
      { get: () => 'https://app.example/' } as never,
    );
  });

  it('refuses a document that is not a form', async () => {
    await expect(service.publish(WS, 'doc-x')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.formPublication.upsert).not.toHaveBeenCalled();
  });

  it('publishes the validated draft from the form- Yorkie document', async () => {
    await service.publish(WS, FORM);
    expect(yorkie.withDocument).toHaveBeenCalledWith(
      FORM,
      expect.any(Function),
      { syncMode: 'readonly', docKeyPrefix: 'form-' },
    );
    const [call] = prisma.formPublication.upsert.mock.calls[0] as [
      {
        where: unknown;
        create: { definition: { theme: unknown; items: unknown } };
        update: unknown;
      },
    ];
    expect(call.where).toEqual({ formId: FORM });
    expect(call.create).toMatchObject({
      formId: FORM,
      version: 1,
      audience: 'link',
      accepting: false,
    });
    expect(call.update).toMatchObject({ version: { increment: 1 } });
    expect(call.create.definition.theme).toEqual({ preset: 'denim' });
    expect(call.create.definition.items).toEqual([NAME]);
  });

  it('refuses to publish an unreadable draft', async () => {
    roots[FORM] = { items: 'nope' };
    await expect(service.publish(WS, FORM)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('links a new sheet in the form folder holding only the response tab', async () => {
    await service.link(WS, FORM, 42, undefined);
    expect(documentService.createDocument).toHaveBeenCalledWith(
      {
        title: 'Intake (Responses)',
        type: 'sheet',
        workspace: { connect: { id: WS } },
        author: { connect: { id: 42 } },
        folder: { connect: { id: 'folder-1' } },
      },
      { actorId: 42, source: { kind: 'blank' } },
    );
    const root = roots['sheet-new'] as SpreadsheetDocument;
    expect(root.tabOrder).toHaveLength(1);
    const tabId = root.tabOrder[0];
    expect(root.tabs[tabId].name).toBe('Form responses');
    expect(formTabMeta(root, tabId, FORM)!.meta.columns).toHaveProperty(
      'qname',
    );
    expect(prisma.formLink.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          formId: FORM,
          sheetId: 'sheet-new',
          tabId,
          sheetBytes: 1234,
          sheetBytesAt: expect.any(Date) as Date,
        },
      }),
    );
  });

  it("labels a new sheet in the linking member's chosen locale", async () => {
    prisma.user.findUnique.mockResolvedValue({ locale: 'ko' });
    await service.link(WS, FORM, 42, undefined);
    expect(documentService.createDocument).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Intake (응답)' }),
      expect.anything(),
    );
    const root = roots['sheet-new'] as SpreadsheetDocument;
    const tabId = root.tabOrder[0];
    expect(root.tabs[tabId].name).toBe('설문 응답');
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    expect(meta.locale).toBe('ko');
    const headerKey = `${meta.headerRowId}|${meta.timestampColId}`;
    expect(ws.cells[headerKey]?.v).toBe('타임스탬프 (UTC)');
  });

  it('falls back to Korean for a Hangul form title when no locale is set', async () => {
    documents[FORM].title = 'IT 장비 요청';
    await service.link(WS, FORM, 42, undefined);
    expect(documentService.createDocument).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'IT 장비 요청 (응답)' }),
      expect.anything(),
    );
    const root = roots['sheet-new'] as SpreadsheetDocument;
    expect(root.tabs[root.tabOrder[0]].name).toBe('설문 응답');
  });

  it('widens the new tab so the timestamp and titles are not clipped', async () => {
    await service.link(WS, FORM, 42, undefined);
    const root = roots['sheet-new'] as SpreadsheetDocument;
    const { meta, ws } = formTabMeta(root, root.tabOrder[0], FORM)!;
    const at = (colId: string) => String(storedAxisOrder(ws, 'column')!.indexOf(colId) + 1);
    expect(ws.colWidths[at(meta.timestampColId)]).toBe(160);
    expect(ws.colWidths[at(meta.columns.qname)]).toBe(200);
  });

  it('links an existing sheet by adding a tab', async () => {
    await service.link(WS, FORM, 42, 'sheet-x');
    expect(documentService.createDocument).not.toHaveBeenCalled();
    const root = roots['sheet-x'] as SpreadsheetDocument;
    expect(root.tabOrder).toHaveLength(2);
  });

  it('labels a new tab Timestamp (UTC) without a time zone', async () => {
    await service.link(WS, FORM, 42, undefined);
    const root = roots['sheet-new'] as SpreadsheetDocument;
    const tabId = root.tabOrder[0];
    const { meta, ws } = formTabMeta(root, tabId, FORM)!;
    expect(
      ws.cells[createWorksheetCellKey(meta.headerRowId, meta.timestampColId)].v,
    ).toBe('Timestamp (UTC)');
  });

  it('labels a new tab Timestamp with the published time zone', async () => {
    prisma.formPublication.findUnique.mockResolvedValueOnce({
      definition: { ...DRAFT, settings: { timeZone: 'Asia/Seoul' } },
    });
    await service.link(WS, FORM, 42, undefined);
    const root = roots['sheet-new'] as SpreadsheetDocument;
    const { meta, ws } = formTabMeta(root, root.tabOrder[0], FORM)!;
    expect(
      ws.cells[createWorksheetCellKey(meta.headerRowId, meta.timestampColId)].v,
    ).toBe('Timestamp');
  });

  describe('setLiveSettings', () => {
    const PUBLISHED = {
      ...DRAFT,
      settings: {
        ...DRAFT.settings,
        accepting: true,
        closedMessage: 'old',
        timeZone: 'Asia/Seoul',
      },
    };

    beforeEach(() => {
      prisma.$queryRaw.mockResolvedValue([
        { definition: structuredClone(PUBLISHED) },
      ]);
      prisma.formPublication.findUnique.mockResolvedValue({
        publicId: 'p',
        version: 2,
        publishedAt: new Date('2026-12-18T00:00:00Z'),
        accepting: false,
        audience: 'link',
        lastSeq: 0,
        definition: structuredClone(PUBLISHED),
      });
    });

    function written() {
      const [call] = prisma.formPublication.update.mock.calls[0] as [
        {
          where: unknown;
          data: {
            accepting?: boolean;
            definition: { settings: Record<string, unknown> };
          };
        },
      ];
      return call;
    }

    it('closes the live form at once, with the message, keeping the version', async () => {
      await service.setLiveSettings(WS, FORM, {
        accepting: false,
        closedMessage: 'Closed for the year',
      });
      const call = written();
      expect(call.where).toEqual({ formId: FORM });
      expect(call.data.accepting).toBe(false);
      expect(call.data.definition).toEqual({
        ...PUBLISHED,
        settings: {
          ...PUBLISHED.settings,
          accepting: false,
          closedMessage: 'Closed for the year',
        },
      });
      expect(prisma.formPublication.upsert).not.toHaveBeenCalled();
    });

    it('locks the publication row before reading the snapshot', async () => {
      await service.setLiveSettings(WS, FORM, { notify: true });
      const [strings] = prisma.$queryRaw.mock.calls[0] as [string[]];
      expect(strings.join('?')).toMatch(/FOR UPDATE/);
    });

    it('turns notify on live without touching the accepting column', async () => {
      await service.setLiveSettings(WS, FORM, { notify: true });
      const call = written();
      expect(call.data).not.toHaveProperty('accepting');
      expect(call.data.definition.settings).toEqual({
        ...PUBLISHED.settings,
        notify: true,
      });
    });

    it('sets and clears the time zone', async () => {
      await service.setLiveSettings(WS, FORM, { timeZone: 'Europe/Paris' });
      expect(written().data.definition.settings.timeZone).toBe('Europe/Paris');
      prisma.formPublication.update.mockClear();
      await service.setLiveSettings(WS, FORM, { timeZone: null });
      expect(written().data.definition.settings).not.toHaveProperty('timeZone');
    });

    it('keeps the stored message when none is given', async () => {
      await service.setLiveSettings(WS, FORM, { accepting: true });
      expect(written().data.definition.settings.closedMessage).toBe('old');
    });

    it('serves the accepting route as an alias', async () => {
      await service.setAccepting(WS, FORM, { accepting: false });
      expect(written().data.accepting).toBe(false);
    });

    it('answers 409 not-published before the first publish', async () => {
      prisma.$queryRaw.mockResolvedValue([]);
      await expect(
        service.setLiveSettings(WS, FORM, { notify: true }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'not-published' },
      });
      expect(prisma.formPublication.update).not.toHaveBeenCalled();
    });

    it.each([
      ['an empty body', {}],
      ['a null body', null],
      ['a string flag', { accepting: 'false' }],
      ['a non-string message', { accepting: false, closedMessage: 5 }],
      [
        'an oversized message',
        { accepting: false, closedMessage: 'x'.repeat(10_001) },
      ],
      ['a string notify', { notify: 'yes' }],
      ['an unknown zone', { timeZone: 'Mars/Olympus' }],
      ['a numeric zone', { timeZone: 9 }],
    ])('rejects %s', async (_label, body) => {
      await expect(
        service.setLiveSettings(WS, FORM, body),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('refuses a document that is not a form', async () => {
      await expect(
        service.setLiveSettings(WS, 'doc-x', { accepting: false }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  it('refuses to link a non-sheet', async () => {
    await expect(service.link(WS, FORM, 42, 'doc-x')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.link(WS, FORM, 42, 5)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('reports status with applied derived from lastSeq', async () => {
    prisma.formPublication.findUnique.mockResolvedValue({
      publicId: 'p',
      version: 2,
      publishedAt: new Date('2026-12-18T00:00:00Z'),
      accepting: true,
      audience: 'members',
      lastSeq: 10,
    });
    prisma.formLink.findUnique.mockResolvedValue({
      sheetId: 'sheet-x',
      tabId: 't',
      sheet: { title: 'Existing' },
    });
    prisma.formSubmission.count.mockResolvedValue(3);
    await expect(service.status(FORM)).resolves.toEqual({
      documentId: FORM,
      publication: {
        publicId: 'p',
        version: 2,
        publishedAt: '2026-12-18T00:00:00.000Z',
        accepting: true,
        audience: 'members',
      },
      link: { sheetId: 'sheet-x', tabId: 't', sheetTitle: 'Existing' },
      respondUrl: 'https://app.example/r/p',
      counts: { pending: 3, applied: 7 },
      capacity: null,
    });
  });

  it('reports the recorded sheet size as capacity, without attaching', async () => {
    prisma.formLink.findUnique.mockResolvedValue({
      sheetId: 'sheet-x',
      tabId: 't',
      sheet: { title: 'Existing' },
      sheetBytes: 2_500_000,
    });
    await expect(service.status(FORM)).resolves.toMatchObject({
      capacity: { used: 2_500_000, budget: 8_000_000 },
    });
    expect(yorkie.withDocument).not.toHaveBeenCalled();
  });

  it('reads an empty page when the linked tab is gone', async () => {
    prisma.formLink.findUnique.mockResolvedValue({
      formId: FORM,
      sheetId: 'sheet-x',
      tabId: 'missing',
    });
    await expect(
      service.responses(WS, FORM, undefined, undefined),
    ).resolves.toEqual({
      columns: [],
      rows: [],
      rowIds: [],
      anchorColId: null,
      total: 0,
    });
  });

  it('reads an empty page when the form has no link', async () => {
    await expect(
      service.responses(WS, FORM, undefined, undefined),
    ).resolves.toEqual({
      columns: [],
      rows: [],
      rowIds: [],
      anchorColId: null,
      total: 0,
    });
    await expect(
      service.responses(WS, FORM, '0', '9999'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('definition routes', () => {
    it('GET returns the sanitized draft, defaulting a never-edited root', async () => {
      await expect(service.getDefinition(WS, FORM)).resolves.toMatchObject({
        title: 'Intake',
        items: [NAME],
        theme: { preset: 'denim' },
        settings: { audience: 'link', accepting: false },
      });
      roots[FORM] = {};
      await expect(service.getDefinition(WS, FORM)).resolves.toMatchObject({
        title: '',
        items: [],
        settings: { audience: 'members' },
      });
      await expect(service.getDefinition(WS, 'doc-x')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('PUT replaces the root in one update, dropping unknown keys', async () => {
      roots[FORM] = { ...DRAFT, stray: 1 };
      const body = {
        title: 'New',
        items: [{ ...NAME, title: 'Who', junk: true }],
        settings: { audience: 'members' },
      };
      const saved = await service.putDefinition(WS, FORM, body);
      expect(saved.items).toEqual([{ ...NAME, title: 'Who' }]);
      expect(roots[FORM]).toEqual(saved);
      expect(roots[FORM]).not.toHaveProperty('stray');
      expect(yorkie.withDocument).toHaveBeenLastCalledWith(
        FORM,
        expect.any(Function),
        { docKeyPrefix: 'form-' },
      );
    });

    it('PUT and publish refuse a header image from outside the workspace', async () => {
      const ID = '0123abcd-0123-4abc-8def-0123456789ab.png';
      const foreign = {
        items: [NAME],
        theme: {
          preset: 'maple',
          headerImage: `/api/v1/workspaces/ws-2/images/${ID}`,
        },
      };
      await expect(service.putDefinition(WS, FORM, foreign)).rejects.toThrow(
        'theme.headerImage',
      );
      roots[FORM] = foreign;
      await expect(service.publish(WS, FORM)).rejects.toThrow(
        'theme.headerImage',
      );
      // A read drops it rather than hiding the draft.
      await expect(service.getDefinition(WS, FORM)).resolves.toMatchObject({
        theme: { preset: 'maple' },
      });
      const own = `/api/v1/workspaces/${WS}/images/${ID}`;
      await expect(
        service.putDefinition(WS, FORM, {
          ...foreign,
          theme: { preset: 'maple', headerImage: own },
        }),
      ).resolves.toMatchObject({ theme: { headerImage: own } });
    });

    it('PUT accepts a form with no questions but publish refuses it', async () => {
      await service.putDefinition(WS, FORM, { items: [] });
      await expect(service.publish(WS, FORM)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('PUT 400s a bad path without writing', async () => {
      const before = roots[FORM];
      const err = await service
        .putDefinition(WS, FORM, { items: [{ ...NAME, type: 'grid' }] })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as BadRequestException).message).toContain('items[0].type');
      expect(roots[FORM]).toBe(before);
    });
  });

  it('publish renames the linked tab headers in one attach', async () => {
    await service.link(WS, FORM, 42, 'sheet-x');
    const linkArgs = prisma.formLink.upsert.mock.calls[0] as [
      { create: { formId: string; sheetId: string; tabId: string } },
    ];
    prisma.formLink.findUnique.mockResolvedValue({
      ...linkArgs[0].create,
      sheet: { title: 'Existing' },
    });
    roots[FORM] = { ...DRAFT, items: [{ ...NAME, title: 'Full name' }] };
    yorkie.withDocument.mockClear();
    await service.publish(WS, FORM);
    const sheetCalls = yorkie.withDocument.mock.calls.filter(
      ([id]) => id === 'sheet-x',
    );
    expect(sheetCalls).toHaveLength(1);
    const root = roots['sheet-x'] as SpreadsheetDocument;
    const { meta, ws } = formTabMeta(root, linkArgs[0].create.tabId, FORM)!;
    expect(
      ws.cells[createWorksheetCellKey(meta.headerRowId, meta.columns.qname)]?.v,
    ).toBe('Full name');
  });
});
