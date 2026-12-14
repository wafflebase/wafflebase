import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  createSpreadsheetDocument,
  getWorksheetCell,
  parseRef,
  writeWorksheetCell,
} from '@wafflebase/sheets';
import type { SpreadsheetDocument } from '@wafflebase/sheets';
import { ApiV1CellsController } from './cells.controller';

const WS = 'ws-1';
const DOC = 'doc-1';

describe('ApiV1CellsController initialRoot', () => {
  let controller: ApiV1CellsController;
  let root: SpreadsheetDocument;
  let withDocument: jest.Mock;
  let documentService: { getDocumentOrThrow: jest.Mock };

  beforeEach(() => {
    // A seeded root, so the write bodies run as they would after Yorkie
    // applies `initialRoot` on a fresh doc.
    root = createSpreadsheetDocument();
    const doc = {
      getRoot: () => root,
      update: (fn: (r: SpreadsheetDocument) => void) => fn(root),
    };
    withDocument = jest.fn((_id: string, cb: (d: typeof doc) => unknown) =>
      Promise.resolve(cb(doc)),
    );
    documentService = {
      getDocumentOrThrow: jest
        .fn()
        .mockResolvedValue({ id: DOC, workspaceId: WS, type: 'sheet' }),
    };
    controller = new ApiV1CellsController(
      { withDocument } as never,
      documentService as never,
    );
  });

  const lastOptions = () => {
    const calls = withDocument.mock.calls as unknown[][];
    return calls.at(-1)?.[2] as
      | { initialRoot?: SpreadsheetDocument; syncMode?: string }
      | undefined;
  };

  const lastInitialRoot = () => lastOptions()?.initialRoot;

  it('setCell seeds the canonical tab-1 root', async () => {
    await controller.setCell(WS, DOC, 'tab-1', 'A1', { value: '5' });
    expect(lastInitialRoot()?.tabOrder).toEqual(['tab-1']);
  });

  it('deleteCell seeds the canonical tab-1 root', async () => {
    await controller.deleteCell(WS, DOC, 'tab-1', 'A1');
    expect(lastInitialRoot()?.tabOrder).toEqual(['tab-1']);
  });

  it('batchUpdate seeds the canonical tab-1 root', async () => {
    await controller.batchUpdate(WS, DOC, 'tab-1', {
      cells: { A1: { value: '1' } },
    });
    expect(lastInitialRoot()?.tabOrder).toEqual(['tab-1']);
  });

  // The read path's own body: every other `getCell` case in this file (and in
  // sheet-document.util.spec.ts) refuses before the attach, so without this one
  // the ref hoisted out of the Yorkie callback is never actually used to read.
  it('getCell reads the stored cell through the hoisted ref', async () => {
    writeWorksheetCell(root.sheets['tab-1'], parseRef('B2'), {
      v: '42',
      f: '=A1+1',
      s: { b: true },
    });

    await expect(controller.getCell(WS, DOC, 'tab-1', 'B2')).resolves.toEqual({
      ref: 'B2',
      value: '42',
      formula: '=A1+1',
      style: { b: true },
    });
    expect(lastOptions()?.syncMode).toBe('readonly');
    expect(lastOptions()?.initialRoot).toBeUndefined();
  });

  it('getCells (read) is readonly and does NOT seed', async () => {
    await controller.getCells(WS, DOC, 'tab-1', undefined);
    expect(lastOptions()?.initialRoot).toBeUndefined();
    expect(lastOptions()?.syncMode).toBe('readonly');
  });

  // `range` filters the stored cells; it must never enumerate the range.
  // A whole-sheet range is ~17 billion refs, and a row past 2^53 never
  // advances, so enumeration hung the event loop (CodeRabbit on #1288).
  it('getCells filters by range bounds without enumerating the range', async () => {
    await controller.batchUpdate(WS, DOC, 'tab-1', {
      cells: { A1: 'a', C3: 'c', Z99: 'z' },
    } as never);
    const refs = async (range: string) =>
      (
        (await controller.getCells(WS, DOC, 'tab-1', range)) as {
          ref: string;
        }[]
      )
        .map((c) => c.ref)
        .sort();
    await expect(refs('A1:A1')).resolves.toEqual(['A1']);
    await expect(refs('C3:A1')).resolves.toEqual(['A1', 'C3']);
    await expect(refs('A1:XFD1048576')).resolves.toEqual(['A1', 'C3', 'Z99']);
    await expect(refs('A9007199254740992:A9007199254740992')).resolves.toEqual(
      [],
    );
  });

  it('setCell merges style into the cell and keeps the value', async () => {
    await controller.setCell(WS, DOC, 'tab-1', 'A1', {
      value: 'x',
      style: { b: true, bg: '#ffff00' },
    });
    const cell = getWorksheetCell(root.sheets['tab-1'], parseRef('A1'));
    expect(cell?.v).toBe('x');
    expect(cell?.s).toMatchObject({ b: true, bg: '#ffff00' });
  });

  it('setCell rejects an invalid style with 400 before opening the doc', async () => {
    await expect(
      controller.setCell(WS, DOC, 'tab-1', 'A1', { style: { al: 'middle' } }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });

  // #1030: parseRef throws a bare Error on a malformed ref, which used to
  // fall through Nest's default filter as a 500 instead of a 400.
  it.each(['setCell', 'deleteCell', 'batchUpdate', 'getCell'] as const)(
    '%s rejects a malformed ref with 400 before opening the doc',
    async (op) => {
      const call = {
        setCell: () =>
          controller.setCell(WS, DOC, 'tab-1', 'notaref', { value: '5' }),
        deleteCell: () => controller.deleteCell(WS, DOC, 'tab-1', 'notaref'),
        batchUpdate: () =>
          controller.batchUpdate(WS, DOC, 'tab-1', {
            cells: { notaref: { value: '5' } },
          }),
        getCell: () => controller.getCell(WS, DOC, 'tab-1', 'notaref'),
      }[op];

      await expect(call()).rejects.toBeInstanceOf(BadRequestException);
      expect(withDocument).not.toHaveBeenCalled();
    },
  );

  // A missing or null `cells` used to reach `Object.entries` and 500.
  it.each([
    ['missing', {}],
    ['null', { cells: null }],
    ['a string', { cells: 'nope' }],
    ['a number', { cells: 123 }],
    ['an array', { cells: [{ value: 'x' }] }],
  ])('batchUpdate rejects a cells payload that is %s', async (_label, body) => {
    await expect(
      controller.batchUpdate(WS, DOC, 'tab-1', body as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
  });

  it('batchUpdate rejects the whole batch if any one ref is malformed, writing nothing', async () => {
    await expect(
      controller.batchUpdate(WS, DOC, 'tab-1', {
        cells: { A1: { value: '1' }, notaref: { value: '2' } },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(withDocument).not.toHaveBeenCalled();
    expect(
      getWorksheetCell(root.sheets['tab-1'], parseRef('A1')),
    ).toBeUndefined();
  });

  // The shorthand every CLI recipe passes. `"Name".value` is `undefined`, so
  // these used to write an EMPTY cell and answer `{"updated": n}` — the
  // documented happy path stored nothing and said it had.
  it('batchUpdate stores a bare string entry as the cell value', async () => {
    const res = await controller.batchUpdate(WS, DOC, 'tab-1', {
      cells: { A1: 'Name', B1: 'Score' },
    });

    expect(res).toEqual({ updated: 2 });
    expect(getWorksheetCell(root.sheets['tab-1'], parseRef('A1'))?.v).toBe(
      'Name',
    );
    expect(getWorksheetCell(root.sheets['tab-1'], parseRef('B1'))?.v).toBe(
      'Score',
    );
  });

  it('batchUpdate stores a bare string starting with = as a formula', async () => {
    // `docs/design/cli.md` pipes exactly this. `f` and `v` are different
    // fields, and a formula stored as a value is never evaluated — the same
    // rule `toCellPatch` applies to an imported CSV cell.
    await controller.batchUpdate(WS, DOC, 'tab-1', {
      cells: { E2: '=SUM(B2:B100)' },
    });

    const cell = getWorksheetCell(root.sheets['tab-1'], parseRef('E2'));
    expect(cell?.f).toBe('=SUM(B2:B100)');
    expect(cell?.v).toBe('');
  });

  it('batchUpdate stores a bare number entry as its digits', async () => {
    await controller.batchUpdate(WS, DOC, 'tab-1', { cells: { C1: 95 } });
    expect(getWorksheetCell(root.sheets['tab-1'], parseRef('C1'))?.v).toBe(
      '95',
    );
  });

  // Neither a cell nor a value any recipe writes — and blanking the cell
  // quietly is what this whole change is against.
  it.each([
    ['a boolean', true],
    ['an array', ['x']],
  ])(
    'batchUpdate rejects an entry that is %s, writing nothing',
    async (_l, entry) => {
      await expect(
        controller.batchUpdate(WS, DOC, 'tab-1', {
          cells: { A1: { value: '1' }, B1: entry },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(withDocument).not.toHaveBeenCalled();
      expect(
        getWorksheetCell(root.sheets['tab-1'], parseRef('A1')),
      ).toBeUndefined();
    },
  );

  it('batchUpdate applies per-cell style', async () => {
    await controller.batchUpdate(WS, DOC, 'tab-1', {
      cells: { A1: { value: '1', style: { i: true } } },
    });
    const cell = getWorksheetCell(root.sheets['tab-1'], parseRef('A1'));
    expect(cell?.s).toMatchObject({ i: true });
  });

  describe('non-sheet documents', () => {
    // A write verb seeds `initialRoot`, and Yorkie applies a seed to any
    // document that is still empty. `withDocument` defaults to the `sheet-`
    // docKey prefix, so a doc / slides / note / pdf / image / file document
    // used to be *written*: the seed created `sheets['tab-1']`, the cell
    // landed in it, and the request answered 200 — leaving a permanent,
    // invisible `sheet-<id>` document alongside the real `doc-<id>` one that
    // a later GET on the same id then read back, so nothing looked wrong.
    // Refusing before `withDocument` is what keeps that phantom from ever
    // being created.
    it.each(['doc', 'slides', 'note', 'pdf', 'image', 'file'] as const)(
      '400s a write against a %s document without opening a Yorkie document',
      async (type) => {
        documentService.getDocumentOrThrow.mockResolvedValue({
          id: DOC,
          workspaceId: WS,
          type,
        });

        await expect(
          controller.setCell(WS, DOC, 'tab-1', 'A1', { value: '5' }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(withDocument).not.toHaveBeenCalled();
      },
    );

    it.each(['setCell', 'deleteCell', 'batchUpdate'] as const)(
      '400s %s without opening a Yorkie document',
      async (op) => {
        documentService.getDocumentOrThrow.mockResolvedValue({
          id: DOC,
          workspaceId: WS,
          type: 'doc',
        });
        const call = {
          setCell: () =>
            controller.setCell(WS, DOC, 'tab-1', 'A1', { value: '5' }),
          deleteCell: () => controller.deleteCell(WS, DOC, 'tab-1', 'A1'),
          batchUpdate: () =>
            controller.batchUpdate(WS, DOC, 'tab-1', {
              cells: { A1: { value: '1' } },
            }),
        }[op];

        await expect(call()).rejects.toBeInstanceOf(BadRequestException);
        // No `withDocument` call at all: no attach, so no `sheet-<id>`
        // document is created and nothing is seeded.
        expect(withDocument).not.toHaveBeenCalled();
      },
    );

    // Reads used to be a deliberate exception: they create nothing, so a
    // non-sheet id fell through to `404 Tab not found` — the empty `sheet-<id>`
    // attach simply has no worksheet. But that is the same status a genuine
    // sheet returns for an unknown `tabId`, so a caller could not tell "this
    // document is not a sheet" from "that tab does not exist", and retried tab
    // ids that were never the problem. Reads now refuse the way the writes and
    // every sibling family do. Breaking change, documented in the Conventions
    // section of packages/documentation/developers/api/sheets.md.
    it.each(['getCells', 'getCell'] as const)(
      '%s on a non-sheet document 400s instead of 404 Tab not found',
      async (op) => {
        documentService.getDocumentOrThrow.mockResolvedValue({
          id: DOC,
          workspaceId: WS,
          type: 'doc',
        });

        const call = {
          getCells: () => controller.getCells(WS, DOC, 'tab-1', undefined),
          getCell: () => controller.getCell(WS, DOC, 'tab-1', 'A1'),
        }[op];

        const error = await call().then(
          () => null,
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(BadRequestException);
        expect(error).not.toBeInstanceOf(NotFoundException);
        expect((error as Error).message).toBe(
          `Cell reads are only available on sheet documents; "${DOC}" is a "doc" document.`,
        );
        // Refused before the attach, so a wrong-type read now costs no Yorkie
        // round-trip either — the same shape as the write guard.
        expect(withDocument).not.toHaveBeenCalled();
      },
    );

    it.each(['doc', 'slides', 'note', 'pdf', 'image', 'file'] as const)(
      '400s a read against a %s document',
      async (type) => {
        documentService.getDocumentOrThrow.mockResolvedValue({
          id: DOC,
          workspaceId: WS,
          type,
        });

        await expect(
          controller.getCells(WS, DOC, 'tab-1', undefined),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(withDocument).not.toHaveBeenCalled();
      },
    );

    // A sheet created over the API and never opened has an empty root until
    // its first write seeds the canonical tab-1 root. Reads describe that
    // seed, so a client can read before writing (and is told the tab exists,
    // since a write to it succeeds), without seeding anything themselves.
    it('reads a never-opened sheet as the canonical empty tab-1, unseeded', async () => {
      const emptyDoc = { getRoot: () => ({}) as SpreadsheetDocument };
      withDocument.mockImplementation(
        (_id: string, cb: (d: typeof emptyDoc) => unknown) =>
          Promise.resolve(cb(emptyDoc)),
      );

      await expect(
        controller.getCells(WS, DOC, 'tab-1', undefined),
      ).resolves.toEqual([]);
      await expect(
        controller.getCell(WS, DOC, 'tab-1', 'B2'),
      ).resolves.toMatchObject({
        ref: 'B2',
        value: null,
      });
      expect(lastOptions()?.initialRoot).toBeUndefined();
      expect(lastOptions()?.syncMode).toBe('readonly');
    });

    // The refusal keys on the document's type, not on the attach coming back
    // empty — so an unknown tab on a genuine sheet is still `404 Tab not
    // found`, still readonly, still unseeded.
    it('still 404s an unknown tab on a genuine sheet, readonly and unseeded', async () => {
      const emptyDoc = { getRoot: () => ({}) as SpreadsheetDocument };
      withDocument.mockImplementation(
        (_id: string, cb: (d: typeof emptyDoc) => unknown) =>
          Promise.resolve(cb(emptyDoc)),
      );

      await expect(
        controller.getCells(WS, DOC, 'no-such-tab', undefined),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(lastOptions()?.initialRoot).toBeUndefined();
      expect(lastOptions()?.syncMode).toBe('readonly');
    });
  });
});
