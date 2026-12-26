import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  createSpreadsheetDocument,
  createWorksheet,
  getWorksheetCell,
  getWorksheetEntries,
  parseRef,
  updateWorksheetCell,
  writeWorksheetCell,
  storedAxisOrder,
} from '@wafflebase/sheets';
import type { SpreadsheetDocument, Worksheet } from '@wafflebase/sheets';
import yorkie from '@yorkie-js/sdk';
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
  it('setCell refuses a cell far below the data with 400', async () => {
    await expect(
      controller.setCell(WS, DOC, 'tab-1', 'A200000', { value: '5' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await controller.setCell(WS, DOC, 'tab-1', 'A10001', { value: '5' });
  });

  it('keeps a sheet dense: an old tab may have it open', async () => {
    await controller.setCell(WS, DOC, 'tab-1', 'A9000', { value: '5' });
    await controller.setCell(WS, DOC, 'tab-1', 'A19001', { value: '5' });
    const { axisVersion, rowOrder } = root.sheets['tab-1'];
    expect(axisVersion).toBeUndefined();
    expect(rowOrder).toHaveLength(19001);
  });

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

/**
 * A batch that grew the row axis once per new row rescanned the whole axis
 * each time and held the event loop for the length of the request. These run
 * on a real detached Yorkie document, where that scan is expensive.
 */
describe('ApiV1CellsController batchUpdate growth', () => {
  type Batch = Parameters<ApiV1CellsController['batchUpdate']>[3];
  type SheetDoc = InstanceType<typeof yorkie.Document<SpreadsheetDocument>>;

  const newDoc = (seed: (ws: Worksheet) => void): SheetDoc => {
    const doc = new yorkie.Document<SpreadsheetDocument>('sheet-growth');
    doc.update((root) => {
      Object.assign(root, createSpreadsheetDocument());
      seed(root.sheets['tab-1']);
    });
    return doc;
  };

  const patch = (doc: unknown, cells: Record<string, unknown>) =>
    new ApiV1CellsController(
      {
        withDocument: (_id: string, cb: (d: unknown) => unknown) =>
          Promise.resolve(cb(doc)),
      } as never,
      {
        getDocumentOrThrow: () =>
          Promise.resolve({ id: DOC, workspaceId: WS, type: 'sheet' }),
      } as never,
    ).batchUpdate(WS, DOC, 'tab-1', { cells } as Batch);

  /** The document wrapped so that full iterations of `rowOrder` are counted. */
  const countingScans = (doc: SheetDoc) => {
    let scans = 0;
    const wrap = <T extends object>(target: T, path: string[]): T =>
      new Proxy(target, {
        get(t, key) {
          if (path.length === 0) {
            if (key === Symbol.iterator) scans += 1;
          } else if (key === path[0]) {
            return wrap(Reflect.get(t, key) as object, path.slice(1));
          }
          return Reflect.get(t, key) as unknown;
        },
      });
    return {
      scans: () => scans,
      doc: {
        update: (fn: (root: SpreadsheetDocument) => void) =>
          doc.update((root) => fn(wrap(root, ['sheets', 'tab-1', 'rowOrder']))),
      },
    };
  };

  it('scans the row axis once however many rows the batch appends', async () => {
    for (const rows of [5, 100]) {
      const counted = countingScans(
        newDoc((ws) => writeWorksheetCell(ws, { r: 3, c: 1 }, { v: 'x' })),
      );
      const cells: Record<string, string> = {};
      for (let r = 4; r < 4 + rows; r++) cells[`A${r}`] = String(r);
      await patch(counted.doc, cells);
      expect(counted.scans()).toBe(1);
    }
  });

  it('refuses a far-away cell but takes a dense append of any size', async () => {
    const far = newDoc((ws) =>
      writeWorksheetCell(ws, { r: 3, c: 1 }, { v: 'x' }),
    );
    await expect(patch(far, { A200000: 'x' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(patch(far, { A1000001: 'x' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(far.getRoot().sheets['tab-1'].rowOrder).toHaveLength(3);

    // Neither deletes, more cells in one row, nor writes to rows that already
    // exist buy extra rows: 10,001 of the new ones here stay empty.
    const padded: Record<string, unknown> = { A10005: 'x', A2: 'x', A3: 'x' };
    for (let r = 4; r < 204; r++) padded[`A${r}`] = null;
    for (let c = 0; c < 26; c++) {
      for (const p of 'ABCDEFGH') {
        padded[`${p}${String.fromCharCode(65 + c)}1`] = 'x';
      }
    }
    await expect(patch(far, padded)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(far.getRoot().sheets['tab-1'].rowOrder).toHaveLength(3);

    const dense: Record<string, string> = {};
    for (let r = 4; r < 10_504; r++) dense[`A${r}`] = 'v';
    await expect(patch(far, dense)).resolves.toEqual({ updated: 10_500 });
  });

  /** The write loop as it was: every cell grows the axes for itself. */
  const applyOneByOne = (doc: SheetDoc, cells: Record<string, unknown>) =>
    doc.update((root) => {
      const ws = root.sheets['tab-1'];
      for (const [ref, raw] of Object.entries(cells)) {
        if (raw === null) {
          writeWorksheetCell(ws, parseRef(ref), undefined);
          continue;
        }
        const data = raw as {
          value?: string;
          formula?: string;
          style?: object;
        };
        updateWorksheetCell(ws, parseRef(ref), (existing) => ({
          ...(existing ?? {}),
          v: data.value ?? existing?.v ?? '',
          f: data.formula ?? existing?.f,
          ...(data.style
            ? { s: { ...(existing?.s ?? {}), ...data.style } }
            : {}),
        }));
      }
    });

  /** Axis ids are random, so compare them by whether they survived. */
  const snapshot = (doc: SheetDoc, before: string[]) => {
    const root = JSON.parse(doc.toJSON()) as SpreadsheetDocument;
    const { rowOrder: _r, colOrder: _c, cells, ...rest } = root.sheets['tab-1'];
    const rowOrder = storedAxisOrder(root.sheets['tab-1'], 'row')!;
    const colOrder = storedAxisOrder(root.sheets['tab-1'], 'column')!;
    const position = (order: string[]) => order.map((id) => before.indexOf(id));
    return {
      rest,
      rows: position(rowOrder),
      cols: position(colOrder),
      uniqueIds: new Set([...rowOrder, ...colOrder]).size,
      storedCells: Object.keys(cells).length,
      cells: Object.fromEntries(
        getWorksheetEntries({ rowOrder, colOrder, cells }),
      ),
    };
  };

  it.each<[string, Record<string, unknown>]>([
    [
      'growth, overwrite, formula, style merge and delete',
      {
        A1: { value: 'new' },
        B2: { style: { i: true } },
        A3: null,
        C9: { formula: '=A1' },
        F4: { value: 'wide', style: { b: true } },
      },
    ],
    ['the same cell spelled twice', { d6: { value: '1' }, D6: { value: '2' } }],
    ['a delete outside the sheet does not grow it', { Z99: null, A1: null }],
    ['a delete far below a write', { A5: { value: 'x' }, Z99: null }],
    ['a delete then a write of one cell', { a1: null, A1: { value: 'x' } }],
    ['an empty batch', {}],
  ])('matches cell-by-cell writes: %s', async (_name, cells) => {
    const seed = (ws: Worksheet) => {
      writeWorksheetCell(ws, { r: 1, c: 1 }, { v: '1', s: { b: true } });
      writeWorksheetCell(ws, { r: 2, c: 2 }, { v: '2', s: { b: true } });
      writeWorksheetCell(ws, { r: 3, c: 1 }, { v: '3' });
    };
    const run = async (apply: (doc: SheetDoc) => unknown) => {
      const doc = newDoc(seed);
      const ws = doc.getRoot().sheets['tab-1'];
      const before = [
        ...storedAxisOrder(ws, 'row')!,
        ...storedAxisOrder(ws, 'column')!,
      ];
      await apply(doc);
      return snapshot(doc, before);
    };

    expect(await run((doc) => patch(doc, cells))).toEqual(
      await run((doc) => applyOneByOne(doc, cells)),
    );
  });
});

/** `axisVersion: 2`; see docs/design/sheets/sparse-axis.md. */
describe('ApiV1CellsController on a sparse worksheet', () => {
  const setup = () => {
    const doc = new yorkie.Document<SpreadsheetDocument>('sheet-sparse-cells');
    doc.update((root) => {
      const initial = createSpreadsheetDocument({
        worksheet: createWorksheet({ axisVersion: 2 }),
      });
      root.tabs = initial.tabs;
      root.tabOrder = initial.tabOrder;
      root.sheets = initial.sheets;
    });
    const controller = new ApiV1CellsController(
      {
        withDocument: (_id: string, cb: (d: typeof doc) => unknown) =>
          Promise.resolve(cb(doc)),
      } as never,
      {
        getDocumentOrThrow: jest
          .fn()
          .mockResolvedValue({ id: DOC, workspaceId: WS, type: 'sheet' }),
      } as never,
    );
    const ws = () => doc.getRoot().sheets['tab-1'];
    const expectNoAxisEntries = () => {
      expect(ws().rowAxis).toHaveLength(0);
      expect(ws().colAxis).toHaveLength(0);
    };
    return { controller, ws, expectNoAxisEntries };
  };

  it('writes, reads and deletes A1000000 without growing the axes', async () => {
    const { controller, ws, expectNoAxisEntries } = setup();
    await controller.setCell(WS, DOC, 'tab-1', 'A1000000', {
      value: 'far',
      style: { b: true },
    });
    expect(Object.keys(ws().cells)).toEqual(['r_1000000|c_1']);
    expectNoAxisEntries();

    const stored = {
      ref: 'A1000000',
      value: 'far',
      formula: null,
      style: { b: true },
    };
    await expect(
      controller.getCell(WS, DOC, 'tab-1', 'A1000000'),
    ).resolves.toEqual(stored);
    await expect(
      controller.getCells(WS, DOC, 'tab-1', 'A999999:B1000000'),
    ).resolves.toEqual([stored]);

    await controller.deleteCell(WS, DOC, 'tab-1', 'A1000000');
    await expect(controller.getCells(WS, DOC, 'tab-1')).resolves.toEqual([]);
  });

  it('batches writes and deletes far apart without growing the axes', async () => {
    const { controller, expectNoAxisEntries } = setup();
    await controller.batchUpdate(WS, DOC, 'tab-1', { cells: { B2: 'gone' } });
    await controller.batchUpdate(WS, DOC, 'tab-1', {
      cells: { A1: 'near', A1000000: 'far', ZZZ1: '=A1', B2: null },
    });
    expectNoAxisEntries();
    const cells = await controller.getCells(WS, DOC, 'tab-1');
    expect(
      cells.map(({ ref, value, formula }) => [ref, value || formula]).sort(),
    ).toEqual([
      ['A1', 'near'],
      ['A1000000', 'far'],
      ['ZZZ1', '=A1'],
    ]);
  });

  it('still refuses a cell past the grid', async () => {
    const { controller, ws } = setup();
    await expect(
      controller.setCell(WS, DOC, 'tab-1', 'A1000001', { value: 'x' }),
    ).rejects.toThrow('past the 1000000 limit');
    await expect(
      controller.batchUpdate(WS, DOC, 'tab-1', { cells: { AAAA1: 'x' } }),
    ).rejects.toThrow('past the 18278 limit');
    expect(Object.keys(ws().cells)).toEqual([]);
  });
});
