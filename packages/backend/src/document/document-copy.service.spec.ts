import { Document as YorkieDocument } from '@yorkie-js/sdk';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  DocumentCopyService,
  reviveLongs,
  stripComments,
  stripStickyAuthors,
} from './document-copy.service';
import {
  DocsYorkieRoot,
  readDocsRoot,
  writeDocsRoot,
} from '../yorkie/docs-tree';
import {
  NoteYorkieRoot,
  readNoteRoot,
  writeNoteRoot,
} from '../yorkie/note-content';
import type { DocsDocument } from '../yorkie/yorkie.types';

type Root = Record<string, unknown>;

const SOURCE = {
  id: 'src-1',
  title: 'Report',
  type: 'sheet',
  workspaceId: 'ws-1',
  folderId: 'fld-1',
  fileId: null,
  fileSize: null,
  mimeType: null,
  authorID: 7,
};

/**
 * A `YorkieService` stand-in: the readonly attach reads `sourceRoot`, the
 * read-write attach records every write into `targetRoot`.
 */
function makeYorkie(sourceRoot: Root) {
  const targetRoot: Root = {};
  const withDocument = jest.fn(
    async (
      _id: string,
      cb: (doc: unknown) => unknown,
      opts?: { syncMode?: string; docKeyPrefix?: string },
    ) => {
      if (opts?.syncMode === 'readonly') {
        return cb({
          toJSON: () => JSON.stringify(sourceRoot),
          getRoot: () => sourceRoot,
        });
      }
      return cb({ update: (fn: (root: Root) => void) => fn(targetRoot) });
    },
  );
  return { yorkie: { withDocument }, targetRoot, withDocument };
}

function makeService(
  opts: {
    sourceRoot?: Root;
    siblings?: Array<{ title: string }>;
    createDocument?: jest.Mock;
    fieldList?: unknown;
    copy?: jest.Mock;
    withDocument?: jest.Mock;
    /** Server-side image copy; reject it to exercise the skip path. */
    imageCopy?: jest.Mock;
    /** Stored size per image, for the byte budget. */
    imageSize?: jest.Mock;
    env?: Record<string, string>;
  } = {},
) {
  const made = makeYorkie(opts.sourceRoot ?? {});
  const withDocument = opts.withDocument ?? made.withDocument;
  const yorkie = opts.withDocument ? { withDocument } : made.yorkie;
  const targetRoot = made.targetRoot;
  const documentService = {
    documents: jest.fn(async () => opts.siblings ?? [{ title: 'Report' }]),
    fieldList: jest.fn(async () => opts.fieldList ?? null),
    createDocument:
      opts.createDocument ?? jest.fn(async () => ({ id: 'copy-1' })),
    deleteDocument: jest.fn(async () => ({ id: 'copy-1' })),
    emitDocumentCreated: jest.fn(async () => undefined),
    setThumbnail: jest.fn((id: string) =>
      Promise.resolve({ doc: { id, thumbnailAt: new Date(0) }, previous: [] }),
    ),
  };
  const fileService = {
    copy:
      opts.copy ??
      jest.fn(async () => '99999999-8888-7777-6666-555555555555.pdf'),
    delete: jest.fn(async () => undefined),
  };
  const imageService = {
    copy:
      opts.imageCopy ??
      jest.fn(async () => '11111111-2222-3333-4444-555555555555.png'),
    // Every fixture image is small, so the byte budget never bites unless a
    // test asks it to.
    size: opts.imageSize ?? jest.fn(async () => 1024),
    delete: jest.fn(async () => undefined),
  };
  const config = { get: (key: string) => opts.env?.[key] };
  const service = new DocumentCopyService(
    documentService as never,
    fileService as never,
    yorkie as never,
    imageService as never,
    config as never,
  );
  return {
    service,
    documentService,
    fileService,
    imageService,
    targetRoot,
    withDocument,
  };
}

describe('DocumentCopyService', () => {
  describe('document.created webhook event', () => {
    it('is left out of the row insert and emitted once the copy is complete', async () => {
      const { service, documentService } = makeService();
      await service.copy(SOURCE as never, 42);
      expect(documentService.createDocument).toHaveBeenCalledWith(
        expect.anything(),
        null,
      );
      expect(documentService.emitDocumentCreated).toHaveBeenCalledWith(
        { id: 'copy-1' },
        { actorId: 42, source: { kind: 'copy', id: SOURCE.id } },
      );
    });

    it('names the template listing as the source of a template use', async () => {
      const { service, documentService } = makeService();
      await service.copy(SOURCE as never, 42, {
        workspaceId: 'ws-2',
        templateId: 'tpl-1',
      });
      expect(documentService.emitDocumentCreated).toHaveBeenCalledWith(
        { id: 'copy-1' },
        { actorId: 42, source: { kind: 'template', id: 'tpl-1' } },
      );
    });

    it('is not emitted for a copy that was rolled back', async () => {
      const { service, documentService } = makeService({
        withDocument: jest.fn(async () => {
          throw new Error('yorkie down');
        }),
      });
      await expect(service.copy(SOURCE as never, 42)).rejects.toThrow();
      expect(documentService.emitDocumentCreated).not.toHaveBeenCalled();
    });

    it('does not fail a finished copy when the event cannot be recorded', async () => {
      const { service, documentService } = makeService();
      documentService.emitDocumentCreated.mockRejectedValue(new Error('db'));
      await expect(service.copy(SOURCE as never, 42)).resolves.toEqual({
        id: 'copy-1',
      });
    });
  });

  it('refuses a trashed source before touching storage or Yorkie', async () => {
    const { service, documentService, fileService, withDocument } =
      makeService();
    await expect(
      service.copy({ ...SOURCE, deletedAt: new Date() } as never, 42),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(documentService.createDocument).not.toHaveBeenCalled();
    expect(fileService.copy).not.toHaveBeenCalled();
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('creates the copy in the source workspace and folder, owned by the copier', async () => {
    const { service, documentService } = makeService();
    await service.copy(SOURCE as never, 42);
    expect(documentService.createDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Report (copy)',
        type: 'sheet',
        author: { connect: { id: 42 } },
        workspace: { connect: { id: 'ws-1' } },
        folder: { connect: { id: 'fld-1' } },
      }),
      null,
    );
  });

  it('de-duplicates the title against the destination folder only', async () => {
    const { service, documentService } = makeService({
      siblings: [{ title: 'Report' }, { title: 'Report (copy)' }],
    });
    await service.copy(SOURCE as never, 42);
    expect(documentService.documents).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-1', folderId: 'fld-1' },
    });
    expect(documentService.createDocument).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Report (copy 2)' }),
      null,
    );
  });

  describe('with a destination (template gallery "use this template")', () => {
    it('creates the copy in the destination workspace, not the source’s', async () => {
      const { service, documentService } = makeService({ siblings: [] });
      await service.copy(SOURCE as never, 42, {
        workspaceId: 'ws-2',
        folderId: 'fld-9',
        title: 'Weekly Report',
      });
      expect(documentService.documents).toHaveBeenCalledWith({
        where: { workspaceId: 'ws-2', folderId: 'fld-9' },
      });
      expect(documentService.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace: { connect: { id: 'ws-2' } },
          folder: { connect: { id: 'fld-9' } },
          author: { connect: { id: 42 } },
        }),
        null,
      );
    });

    it('names the new document after the template, without "(copy)"', async () => {
      const { service, documentService } = makeService({ siblings: [] });
      await service.copy(SOURCE as never, 42, {
        workspaceId: 'ws-2',
        title: 'Weekly Report',
      });
      expect(documentService.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Weekly Report' }),
        null,
      );
    });

    it('lands in the destination root when no folder is given', async () => {
      // Not the *source's* folder: that id belongs to another workspace and
      // would either fail the FK or file the document somewhere invisible.
      const { service, documentService } = makeService({ siblings: [] });
      await service.copy(SOURCE as never, 42, { workspaceId: 'ws-2' });
      expect(documentService.documents).toHaveBeenCalledWith({
        where: { workspaceId: 'ws-2', folderId: null },
      });
      expect(documentService.createDocument).toHaveBeenCalledWith(
        expect.not.objectContaining({ folder: expect.anything() }),
        null,
      );
    });

    it('de-duplicates the template title against the destination', async () => {
      const { service, documentService } = makeService({
        siblings: [{ title: 'Weekly Report' }],
      });
      await service.copy(SOURCE as never, 42, {
        workspaceId: 'ws-2',
        title: 'Weekly Report',
      });
      expect(documentService.createDocument).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Weekly Report (2)' }),
        null,
      );
    });
  });

  it('copies a whole sheet root, tabs included', async () => {
    const sourceRoot = {
      tabs: { t1: { id: 't1', name: 'Sheet1' }, t2: { id: 't2', name: 'Q3' } },
      tabOrder: ['t1', 't2'],
      sheets: { t1: { cells: { A1: { v: '1' } } }, t2: { cells: {} } },
    };
    const { service, targetRoot } = makeService({ sourceRoot });
    await service.copy(SOURCE as never, 42);
    expect(targetRoot).toEqual(sourceRoot);
  });

  it('skips the write when the source was never opened', async () => {
    const { service, withDocument } = makeService({ sourceRoot: {} });
    await service.copy(SOURCE as never, 42);
    // Read only — no second attach to seed an empty root the editor would
    // create anyway.
    expect(withDocument).toHaveBeenCalledTimes(1);
  });

  it('carries a doc’s blocks through the Tree serializer', async () => {
    // Real Yorkie documents on both ends: a fake root cannot exercise this arm,
    // because `readDocsRoot` needs a live `Tree` and `writeDocsRoot` seeds one
    // unconditionally — asserting `content` is defined would pass on no content
    // at all.
    const original: DocsDocument = {
      blocks: [
        {
          id: 'b1',
          type: 'paragraph',
          inlines: [{ text: 'copied text', style: { bold: true } }],
          style: {
            alignment: 'left',
            lineHeight: 1.5,
            marginTop: 0,
            marginBottom: 8,
            textIndent: 0,
            marginLeft: 0,
          },
        },
      ],
    };
    const sourceDoc = new YorkieDocument<DocsYorkieRoot>('doc-src');
    sourceDoc.update((root) => writeDocsRoot(root, original));
    const targetDoc = new YorkieDocument<DocsYorkieRoot>('doc-target');

    const withDocument = jest.fn(
      async (
        _id: string,
        cb: (doc: unknown) => unknown,
        opts?: { syncMode?: string; docKeyPrefix?: string },
      ) => cb(opts?.syncMode === 'readonly' ? sourceDoc : targetDoc),
    );
    const { service } = makeService({ withDocument });
    await service.copy({ ...SOURCE, type: 'doc' } as never, 42);

    expect(readDocsRoot(targetDoc.getRoot())).toEqual(original);
    // Both attaches use the docs key prefix, not the sheet one.
    for (const call of withDocument.mock.calls) {
      expect(call[2]).toEqual(
        expect.objectContaining({ docKeyPrefix: 'doc-' }),
      );
    }
  });

  it('gives the copy of a fillable form its field list', async () => {
    const fieldList = { version: 1, lines: {}, fields: [] };
    const { service, documentService } = makeService({ fieldList });
    await service.copy({ ...SOURCE, type: 'doc' } as never, 42);
    expect(documentService.fieldList).toHaveBeenCalledWith('src-1');
    expect(documentService.createDocument).toHaveBeenCalledWith(
      expect.objectContaining({ fieldList }),
      null,
    );
  });

  it('gives the copy of any other document none', async () => {
    const { service, documentService } = makeService();
    await service.copy({ ...SOURCE, type: 'doc' } as never, 42);
    expect(documentService.createDocument).toHaveBeenCalledWith(
      expect.not.objectContaining({ fieldList: expect.anything() }),
      null,
    );
  });

  it('carries a note’s markdown through the Text serializer', async () => {
    const markdown = '# Title\n\nbody text\n';
    const sourceDoc = new YorkieDocument<NoteYorkieRoot>('note-src');
    sourceDoc.update((root) => writeNoteRoot(root, { content: markdown }));
    const targetDoc = new YorkieDocument<NoteYorkieRoot>('note-target');

    const withDocument = jest.fn(
      async (
        _id: string,
        cb: (doc: unknown) => unknown,
        opts?: { syncMode?: string; docKeyPrefix?: string },
      ) => cb(opts?.syncMode === 'readonly' ? sourceDoc : targetDoc),
    );
    const { service } = makeService({ withDocument });
    await service.copy({ ...SOURCE, type: 'note' } as never, 42);

    expect(readNoteRoot(targetDoc.getRoot())).toEqual({ content: markdown });
  });

  it('does not carry the source’s comment threads into the copy', async () => {
    const thread = {
      id: 'th-1',
      anchor: { kind: 'cell', tabId: 't1', rowId: 1, colId: 1 },
      comments: [],
      resolved: false,
      createdAt: 1_780_000_000_000,
    };
    const sourceRoot = {
      tabs: { t1: { id: 't1', name: 'Sheet1' } },
      sheets: {
        t1: { cells: { A1: { v: '1' } }, comments: { 'th-1': thread } },
      },
    };
    const { service, targetRoot } = makeService({ sourceRoot });
    await service.copy(SOURCE as never, 42);
    const sheets = targetRoot.sheets as Record<string, Record<string, unknown>>;
    // The container itself survives (worksheets seed `comments: {}` so
    // concurrent first comments merge) — only the threads are dropped.
    expect(sheets.t1.comments).toEqual({});
    expect(sheets.t1.cells).toEqual({ A1: { v: '1' } });
    // The source is untouched.
    expect(sourceRoot.sheets.t1.comments).toEqual({ 'th-1': thread });
  });

  it('writes out-of-32-bit-range integers as Yorkie Longs', async () => {
    const sourceRoot = {
      tabs: {},
      sheets: {
        t1: { cells: {}, importedAt: 1_780_000_000_000, frozenRows: 2 },
      },
    };
    const { service, targetRoot } = makeService({ sourceRoot });
    await service.copy(SOURCE as never, 42);
    const sheets = targetRoot.sheets as Record<string, Record<string, unknown>>;
    // A plain number here would be stored as a 32-bit Integer and truncated.
    expect(typeof sheets.t1.importedAt).toBe('bigint');
    expect(Number(sheets.t1.importedAt)).toBe(1_780_000_000_000);
    // In-range integers stay plain numbers.
    expect(sheets.t1.frozenRows).toBe(2);
  });

  it('rejects a source whose stored file reference is not a blob id', async () => {
    const { service, fileService, documentService } = makeService();
    await expect(
      service.copy(
        { ...SOURCE, type: 'pdf', fileId: '../../etc/passwd' } as never,
        42,
      ),
    ).rejects.toThrow();
    expect(fileService.copy).not.toHaveBeenCalled();
    expect(documentService.createDocument).not.toHaveBeenCalled();
  });

  it('copies the blob and carries its metadata for a file-backed document', async () => {
    const { service, documentService, fileService, withDocument } =
      makeService();
    await service.copy(
      {
        ...SOURCE,
        type: 'pdf',
        fileId: '11111111-2222-3333-4444-555555555555.pdf',
        fileSize: 1234,
        mimeType: 'application/pdf',
      } as never,
      42,
    );
    expect(fileService.copy).toHaveBeenCalledWith(
      '11111111-2222-3333-4444-555555555555.pdf',
    );
    expect(documentService.createDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        fileId: '99999999-8888-7777-6666-555555555555.pdf',
        fileSize: 1234,
        mimeType: 'application/pdf',
      }),
      null,
    );
    // A blob document has no CRDT content to attach to.
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('deletes the copied blob when the row cannot be created', async () => {
    const createDocument = jest.fn(async () => {
      throw new Error('db down');
    });
    const { service, fileService } = makeService({ createDocument });
    await expect(
      service.copy(
        {
          ...SOURCE,
          type: 'pdf',
          fileId: '11111111-2222-3333-4444-555555555555.pdf',
        } as never,
        42,
      ),
    ).rejects.toThrow('db down');
    expect(fileService.delete).toHaveBeenCalledWith(
      '99999999-8888-7777-6666-555555555555.pdf',
    );
  });

  it('rolls back the row when the content copy fails', async () => {
    const { service, documentService, withDocument } = makeService({
      sourceRoot: { tabs: {} },
    });
    withDocument.mockRejectedValue(new Error('yorkie down'));
    await expect(service.copy(SOURCE as never, 42)).rejects.toThrow(
      'yorkie down',
    );
    // No empty document is left behind claiming to be a copy.
    expect(documentService.deleteDocument).toHaveBeenCalledWith({
      id: 'copy-1',
    });
  });

  it('keeps the copied blob when the row it belongs to cannot be rolled back', async () => {
    const { service, documentService, fileService } = makeService();
    documentService.deleteDocument.mockRejectedValue(new Error('db down'));
    await expect(
      // An unknown type with a blob: the content copy refuses it *after* the
      // blob and the row exist, which is the only way both rollbacks run.
      service.copy(
        {
          ...SOURCE,
          type: 'gizmo',
          fileId: '11111111-2222-3333-4444-555555555555.pdf',
        } as never,
        42,
      ),
    ).rejects.toThrow(BadRequestException);
    // The row survived the rollback, so deleting its bytes would leave a
    // document that opens and 404s — worse than an orphaned blob.
    expect(fileService.delete).not.toHaveBeenCalled();
  });

  it('reads and writes a slides root under the slides- key prefix', async () => {
    const { service, withDocument } = makeService({
      sourceRoot: { slides: [{ id: 's1' }] },
    });
    await service.copy({ ...SOURCE, type: 'slides' } as never, 42);
    for (const call of withDocument.mock.calls) {
      expect(call[2]).toEqual(
        expect.objectContaining({ docKeyPrefix: 'slides-' }),
      );
    }
    expect(withDocument).toHaveBeenCalledTimes(2);
  });

  it("keeps a deck's embedded fonts, also across workspaces", async () => {
    // `/fonts/<id>` is not workspace-scoped, so nothing has to be re-hosted.
    const meta = {
      fonts: [
        {
          family: 'Brand',
          src: '/fonts/0b9f3f0e-1111-4222-8333-444455556666.ttf',
        },
      ],
    };
    const { service, targetRoot } = makeService({
      sourceRoot: { meta, slides: [{ id: 's1' }] },
    });
    await service.copy({ ...SOURCE, type: 'slides' } as never, 42, {
      workspaceId: 'ws-other',
    });
    expect(targetRoot.meta).toEqual(meta);
  });

  it('reads and writes a form root under the form- key prefix', async () => {
    const { service, withDocument } = makeService({
      sourceRoot: { title: 'Survey', items: [{ id: 'q1' }] },
    });
    await service.copy({ ...SOURCE, type: 'form' } as never, 42);
    for (const call of withDocument.mock.calls) {
      expect(call[2]).toEqual(
        expect.objectContaining({ docKeyPrefix: 'form-' }),
      );
    }
    expect(withDocument).toHaveBeenCalledTimes(2);
  });

  it("gives a copied form without a zone the caller's zone", async () => {
    const { service, targetRoot } = makeService({
      sourceRoot: { title: 'Sign-up', settings: { accepting: true } },
    });
    await service.copy({ ...SOURCE, type: 'form' } as never, 42, {
      workspaceId: 'ws-1',
      formTimeZone: 'Asia/Seoul',
    });
    expect(targetRoot.settings).toEqual({
      accepting: true,
      timeZone: 'Asia/Seoul',
    });
  });

  it('keeps the zone a copied form already names', async () => {
    const { service, targetRoot } = makeService({
      sourceRoot: { settings: { timeZone: 'Europe/Paris' } },
    });
    await service.copy({ ...SOURCE, type: 'form' } as never, 42, {
      workspaceId: 'ws-1',
      formTimeZone: 'Asia/Seoul',
    });
    expect(targetRoot.settings).toEqual({ timeZone: 'Europe/Paris' });
  });

  it('applies the form zone to forms only', async () => {
    const { service, targetRoot } = makeService({
      sourceRoot: { settings: { foo: 1 } },
    });
    await service.copy({ ...SOURCE, type: 'board' } as never, 42, {
      workspaceId: 'ws-1',
      formTimeZone: 'Asia/Seoul',
    });
    expect(targetRoot.settings).toEqual({ foo: 1 });
  });

  it('copies a document that sits at the workspace root', async () => {
    const { service, documentService } = makeService();
    await service.copy({ ...SOURCE, folderId: null } as never, 42);
    expect(documentService.documents).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-1', folderId: null },
    });
    // No `folder` connect at all, rather than one connecting to null.
    expect(documentService.createDocument).toHaveBeenCalledWith(
      expect.not.objectContaining({ folder: expect.anything() }),
      null,
    );
  });

  it('refuses a document type it has no copy path for', async () => {
    const { service, documentService } = makeService();
    // A future type would otherwise copy as an empty document and report
    // success; the row it already created is rolled back.
    await expect(
      service.copy({ ...SOURCE, type: 'gizmo' } as never, 42),
    ).rejects.toThrow(BadRequestException);
    expect(documentService.deleteDocument).toHaveBeenCalledWith({
      id: 'copy-1',
    });
  });
});

describe('DocumentCopyService board rituals', () => {
  it('copies a board without its stamps, vote, timer or comments', async () => {
    const sourceRoot = {
      meta: { title: 'Retro', anonymous: true },
      elements: [{ id: 'e1', type: 'shape' }],
      comments: { 'th-1': { anchor: {} } },
      stamps: { 'e1:u1:plus1': { elementId: 'e1' } },
      voting: { id: 'v1', status: 'ended', ballots: { u1: ['e1'] } },
      timer: { endsAt: 1_780_000_000_000, durationMs: 300_000 },
    };
    const { service, targetRoot } = makeService({ sourceRoot });
    await service.copy({ ...SOURCE, type: 'board' } as never, 42);
    expect(targetRoot).toEqual({
      meta: { title: 'Retro', anonymous: true },
      elements: [{ id: 'e1', type: 'shape' }],
      comments: {},
      stamps: {},
    });
  });
});

describe('DocumentCopyService board sticky authors', () => {
  const sticky = (id: string) => ({
    id,
    type: 'shape',
    data: {
      kind: 'roundRect',
      role: 'sticky',
      author: 'Ada Lovelace',
      showAuthor: true,
    },
  });
  const sourceRoot = () => ({
    meta: { title: 'Retro' },
    elements: [
      sticky('s1'),
      {
        id: 'g1',
        type: 'group',
        data: {
          children: [
            { id: 'g2', type: 'group', data: { children: [sticky('s2')] } },
          ],
        },
      },
    ],
  });
  const authorsIn = (root: Root): unknown[] => {
    const out: unknown[] = [];
    const walk = (els: unknown) => {
      for (const el of (els as Array<{ type: string; data: Root }>) ?? []) {
        if (el.type === 'group') walk(el.data.children);
        else out.push(el.data.author ?? el.data.showAuthor);
      }
    };
    walk(root.elements);
    return out;
  };

  it('strips sticky authors, nested in groups too, when the copy crosses workspaces', async () => {
    const { service, targetRoot } = makeService({ sourceRoot: sourceRoot() });
    await service.copy({ ...SOURCE, type: 'board' } as never, 42, {
      workspaceId: 'ws-2',
    });
    expect(authorsIn(targetRoot)).toEqual([undefined, undefined]);
    // Everything else about the sticky survives.
    expect(targetRoot.elements).toEqual(
      expect.arrayContaining([
        {
          id: 's1',
          type: 'shape',
          data: { kind: 'roundRect', role: 'sticky' },
        },
      ]),
    );
  });

  it('keeps them for a copy inside the same workspace', async () => {
    const { service, targetRoot } = makeService({ sourceRoot: sourceRoot() });
    await service.copy({ ...SOURCE, type: 'board' } as never, 42);
    expect(authorsIn(targetRoot)).toEqual(['Ada Lovelace', 'Ada Lovelace']);
  });

  it('keeps them for a template used inside its own workspace', async () => {
    const { service, targetRoot } = makeService({ sourceRoot: sourceRoot() });
    await service.copy({ ...SOURCE, type: 'board' } as never, 42, {
      workspaceId: SOURCE.workspaceId,
      title: 'Retro template',
    });
    expect(authorsIn(targetRoot)).toEqual(['Ada Lovelace', 'Ada Lovelace']);
  });
});

describe('stripStickyAuthors', () => {
  it('walks a group tree deeper than the call stack without overflowing', () => {
    let el: Root = {
      id: 'leaf',
      type: 'shape',
      data: { role: 'sticky', author: 'Ada' },
    };
    const leaf = el;
    for (let i = 0; i < 200_000; i++) {
      el = { id: `g${i}`, type: 'group', data: { children: [el] } };
    }
    expect(() => stripStickyAuthors([el])).not.toThrow();
    expect((leaf.data as Root).author).toBeUndefined();
  });
});

describe('stripComments', () => {
  it('empties a root-level comments map', () => {
    expect(stripComments({ comments: { 'th-1': {} }, a: 1 })).toEqual({
      comments: {},
      a: 1,
    });
  });

  it('leaves a root with neither comments nor sheets alone', () => {
    expect(stripComments({ slides: [{ id: 's1' }] })).toEqual({
      slides: [{ id: 's1' }],
    });
  });
});

describe('reviveLongs', () => {
  it('re-coerces out-of-range integers inside arrays', () => {
    expect(reviveLongs([1, 1_780_000_000_000])).toEqual([
      1,
      BigInt(1_780_000_000_000),
    ]);
  });

  it('re-coerces negative out-of-range integers', () => {
    expect(reviveLongs(-1_780_000_000_000)).toEqual(BigInt(-1_780_000_000_000));
  });

  it('leaves non-integers and in-range integers as they are', () => {
    expect(reviveLongs({ a: 1.5, b: 2147483647, c: 'x' })).toEqual({
      a: 1.5,
      b: 2147483647,
      c: 'x',
    });
  });
});

describe('cross-workspace image re-hosting', () => {
  const IMG = '11111111-2222-3333-4444-555555555555.png';
  const NEW = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.png';
  const own = `/api/v1/workspaces/ws-1/images/${IMG}`;
  const foreign = `/api/v1/workspaces/ws-9/images/${IMG}`;
  // `SheetImage.src` — the real field, so these tests exercise a shape the
  // product actually produces.
  const rootWith = (src: string) => ({
    sheets: { t1: { images: { i1: { src } } } },
  });

  it('re-hosts into the destination workspace and rewrites the reference', async () => {
    // The defect this closes: workspace-scoped images are read back through an
    // access-gated route, so before this a template used in another workspace
    // arrived with every image 403ing.
    const { service, imageService, targetRoot } = makeService({
      sourceRoot: rootWith(own),
      imageCopy: jest.fn(async () => NEW),
    });
    await service.copy(SOURCE as never, 42, { workspaceId: 'ws-2' });

    expect(imageService.copy).toHaveBeenCalledWith(`ws-1/${IMG}`, 'ws-2');
    expect(targetRoot).toMatchObject({
      sheets: {
        t1: {
          images: { i1: { src: `/api/v1/workspaces/ws-2/images/${NEW}` } },
        },
      },
    });
  });

  it('re-hosts an absolute reference under the public API address', async () => {
    const { service, imageService } = makeService({
      sourceRoot: rootWith(`https://office.example.com/backend${own}`),
      env: { PUBLIC_API_URL: 'https://office.example.com/backend' },
    });
    await service.copy(SOURCE as never, 42, { workspaceId: 'ws-2' });
    expect(imageService.copy).toHaveBeenCalledWith(`ws-1/${IMG}`, 'ws-2');
  });

  it('leaves a reference naming another workspace untouched, and copies nothing', async () => {
    // The cross-tenant case. That workspace id sits in author-written content,
    // so re-hosting whatever is found would have the server read an image out
    // of a workspace the copier cannot reach (IDOR). It goes on 403ing, which
    // is what it did for the original too.
    const { service, imageService, targetRoot } = makeService({
      sourceRoot: rootWith(foreign),
    });
    await service.copy(SOURCE as never, 42, { workspaceId: 'ws-2' });

    expect(imageService.copy).not.toHaveBeenCalled();
    expect(targetRoot).toMatchObject({
      sheets: { t1: { images: { i1: { src: foreign } } } },
    });
  });

  it('does nothing when the copy stays inside one workspace', async () => {
    // The stored URLs still resolve, so there is nothing to do and nothing to
    // pay for — this is the "Make a copy" path.
    const { service, imageService } = makeService({
      sourceRoot: rootWith(own),
    });
    await service.copy(SOURCE as never, 42);
    expect(imageService.copy).not.toHaveBeenCalled();
  });

  it('degrades by default: one unreadable image does not lose the document', async () => {
    const reports: unknown[] = [];
    const { service, documentService } = makeService({
      sourceRoot: rootWith(own),
      imageCopy: jest.fn(() => Promise.reject(new Error('gone'))),
    });
    await expect(
      service.copy(SOURCE as never, 42, {
        workspaceId: 'ws-2',
        onImages: (r) => reports.push(r),
      }),
    ).resolves.toBeDefined();
    expect(documentService.deleteDocument).not.toHaveBeenCalled();
    expect(reports[0]).toMatchObject({ rehosted: 0, skipped: [{ url: own }] });
  });

  it('fails the whole copy when the caller asked it to', async () => {
    // Promotion's policy: a reviewer approving a template publishes it to
    // everyone, so broken first-party images become a defect nobody
    // downstream can fix.
    const { service, documentService } = makeService({
      sourceRoot: rootWith(own),
      imageCopy: jest.fn(() => Promise.reject(new Error('gone'))),
    });
    await expect(
      service.copy(SOURCE as never, 42, {
        workspaceId: 'ws-2',
        onImageFailure: 'fail',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(documentService.deleteDocument).toHaveBeenCalled();
  });

  it('takes back the objects it created when the copy is rolled back', async () => {
    // Before this, a `copyContent` failure after a successful re-host orphaned
    // the new objects with nothing to sweep them.
    const withDocument = jest.fn((id: string) =>
      id === 'copy-1'
        ? Promise.reject(new Error('write failed'))
        : Promise.resolve(rootWith(own)),
    );
    const { service, imageService } = makeService({
      withDocument,
      imageCopy: jest.fn(async () => NEW),
    });
    await expect(
      service.copy(SOURCE as never, 42, { workspaceId: 'ws-2' }),
    ).rejects.toThrow();
    expect(imageService.delete).toHaveBeenCalledWith(`ws-2/${NEW}`);
  });
});

describe('the image report', () => {
  const IMG = '11111111-2222-3333-4444-555555555555.png';
  const rootWith = (src: string) => ({
    sheets: { t1: { images: { i1: { src } } } },
  });

  it('reports a reference belonging to another workspace', async () => {
    // Dropped silently, this is indistinguishable from a document with no
    // images — and a reviewer would approve a listing whose every image 403s.
    const reports: Array<{ skipped: Array<{ reason: string }> }> = [];
    const { service } = makeService({
      sourceRoot: rootWith(`/api/v1/workspaces/ws-9/images/${IMG}`),
    });
    await service.copy(SOURCE as never, 42, {
      workspaceId: 'ws-2',
      onImages: (r) => reports.push(r),
    });
    expect(reports[0].skipped).toEqual([
      {
        url: `/api/v1/workspaces/ws-9/images/${IMG}`,
        reason: 'belongs to another workspace',
      },
    ]);
  });

  it('refuses the copy under the fail policy when a reference is foreign', async () => {
    // Promotion's policy has to see this case, which it could not before the
    // ineligible refs were reported.
    const { service } = makeService({
      sourceRoot: rootWith(`/api/v1/workspaces/ws-9/images/${IMG}`),
    });
    await expect(
      service.copy(SOURCE as never, 42, {
        workspaceId: 'ws-2',
        onImageFailure: 'fail',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('stops at the byte budget instead of copying without limit', async () => {
    const reports: Array<{
      rehosted: number;
      skipped: Array<{ reason: string }>;
    }> = [];
    const { service, imageService } = makeService({
      sourceRoot: {
        sheets: {
          t1: {
            images: {
              a: { src: `/api/v1/workspaces/ws-1/images/${IMG}` },
              b: {
                src: '/api/v1/workspaces/ws-1/images/22222222-3333-4444-5555-666666666666.png',
              },
            },
          },
        },
      },
      // Each image alone is inside the budget; the two together are not.
      imageSize: jest.fn(async () => 40 * 1024 * 1024),
    });
    await service.copy(SOURCE as never, 42, {
      workspaceId: 'ws-2',
      onImages: (r) => reports.push(r),
    });
    expect(reports[0].rehosted).toBe(1);
    expect(reports[0].skipped[0].reason).toMatch(/MB limit/);
    expect(imageService.copy).toHaveBeenCalledTimes(1);
  });

  /** A real `Text`-backed note, since `readNoteRoot` needs one. */
  function noteService(markdown: string) {
    const sourceDoc = new YorkieDocument<NoteYorkieRoot>('note-src');
    sourceDoc.update((root) => writeNoteRoot(root, { content: markdown }));
    const targetDoc = new YorkieDocument<NoteYorkieRoot>('note-target');
    const withDocument = jest.fn(
      async (
        _id: string,
        cb: (doc: unknown) => unknown,
        opts?: { syncMode?: string; docKeyPrefix?: string },
      ) => cb(opts?.syncMode === 'readonly' ? sourceDoc : targetDoc),
    );
    return makeService({ withDocument });
  }

  it('applies the fail policy to a note, which never reaches the re-host loop', async () => {
    // The check used to live inside `rehostImages`, which a note never calls —
    // so a `fail`-policy promotion succeeded on exactly the type it should
    // refuse.
    const { service } = noteService(
      `![x](/api/v1/workspaces/ws-1/images/${IMG})`,
    );
    await expect(
      service.copy({ ...SOURCE, type: 'note' } as never, 42, {
        workspaceId: 'ws-2',
        onImageFailure: 'fail',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('says nothing about a note that holds no workspace image', async () => {
    // A report claiming lost images that never existed is its own kind of lie.
    const reports: Array<{ skipped: unknown[] }> = [];
    const { service } = noteService('# Plain');
    await service.copy({ ...SOURCE, type: 'note' } as never, 42, {
      workspaceId: 'ws-2',
      onImages: (r) => reports.push(r),
    });
    expect(reports[0].skipped).toEqual([]);
  });
});

describe('DocumentCopyService thumbnails', () => {
  const SM = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1.webp';
  const LG = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2.webp';
  const WITH_THUMB = {
    ...SOURCE,
    thumbnailSmId: SM,
    thumbnailLgId: LG,
    thumbnailHash: 'abcd',
    thumbnailAt: new Date(0),
  };

  it('gives the copy its own duplicate of the source preview', async () => {
    let n = 0;
    const copy = jest.fn(() =>
      Promise.resolve(`cccccccc-cccc-cccc-cccc-ccccccccccc${++n}.webp`),
    );
    const { service, documentService } = makeService({ copy });
    const created = await service.copy(WITH_THUMB as never, 42);
    expect(copy.mock.calls).toEqual([[SM], [LG]]);
    expect(documentService.setThumbnail).toHaveBeenCalledWith('copy-1', {
      smId: 'cccccccc-cccc-cccc-cccc-ccccccccccc1.webp',
      lgId: 'cccccccc-cccc-cccc-cccc-ccccccccccc2.webp',
      hash: 'abcd',
    });
    expect(created).toMatchObject({ id: 'copy-1' });
  });

  // The card shows the title, and a copy's title differs ("… (copy)"): the
  // copy draws its own the first time its Share dialog opens.
  it('never carries the share card over to the copy', async () => {
    const CARD = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeee1.jpg';
    let n = 0;
    const copy = jest.fn(() =>
      Promise.resolve(`cccccccc-cccc-cccc-cccc-ccccccccccc${++n}.webp`),
    );
    const { service, documentService } = makeService({ copy });
    await service.copy(
      {
        ...WITH_THUMB,
        shareCardId: CARD,
        shareCardKey: 'k1',
        shareCardAt: new Date(0),
      } as never,
      42,
    );
    expect(copy.mock.calls).toEqual([[SM], [LG]]);
    const [data] = documentService.createDocument.mock.calls[0] as [
      Record<string, unknown>,
    ];
    expect(data).not.toHaveProperty('shareCardId');
    expect(data).not.toHaveProperty('shareCardKey');
    expect(data).not.toHaveProperty('shareCardAt');
  });

  it('does not touch storage when the source has no preview', async () => {
    const { service, documentService, fileService } = makeService();
    await service.copy(SOURCE as never, 42);
    expect(fileService.copy).not.toHaveBeenCalled();
    expect(documentService.setThumbnail).not.toHaveBeenCalled();
  });

  it('keeps the copy and discards stored renditions when the preview copy fails', async () => {
    const copy = jest
      .fn()
      .mockResolvedValueOnce('cccccccc-cccc-cccc-cccc-ccccccccccc1.webp')
      .mockRejectedValueOnce(new Error('s3 down'));
    const { service, fileService, documentService } = makeService({ copy });
    await expect(service.copy(WITH_THUMB as never, 42)).resolves.toMatchObject({
      id: 'copy-1',
    });
    expect(fileService.delete).toHaveBeenCalledWith(
      'cccccccc-cccc-cccc-cccc-ccccccccccc1.webp',
    );
    expect(documentService.setThumbnail).not.toHaveBeenCalled();
    expect(documentService.deleteDocument).not.toHaveBeenCalled();
  });
});
