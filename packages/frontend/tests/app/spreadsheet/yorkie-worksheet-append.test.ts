// @vitest-environment dom-free
import { test, expect } from 'vitest';
import yorkie, { SyncMode } from '@yorkie-js/sdk';
import {
  appendWorksheetColumns,
  appendWorksheetRows,
  initialSpreadsheetDocument,
  readWorksheetRowsByColumnIds,
  toSref,
  type Cell,
  type Range,
  type Worksheet,
} from '@wafflebase/sheets';
import { YorkieStore } from '@/app/spreadsheet/yorkie-store';

/**
 * `appendWorksheetRows` is how form responses land in a linked sheet. It
 * inserts fresh row ids after the last data row's id instead of writing at
 * a "first empty row" index, so a server writer working from a stale
 * snapshot cannot overwrite a row another writer — or an editor — changed
 * concurrently. These cases prove that on two real Yorkie clients: the
 * appended rows survive concurrent appends, sorts, row inserts and row
 * deletes, and both replicas converge.
 *
 * The other side of each case goes through `YorkieStore`, the editor's real
 * write path. The sort replays `Sheet.sortFilterByColumn`'s store calls
 * (`getGrid` → `deleteRange` → `setGrid`, all by index).
 *
 * Opt-in like the rest of the Yorkie slice (`YORKIE_RPC_ADDR`).
 */

const shouldRunYorkieCases = Boolean(process.env.YORKIE_RPC_ADDR);

type YorkieClient = {
  activate(): Promise<void>;
  deactivate(): Promise<void>;
  attach(doc: object, options?: object): Promise<object>;
  detach(doc: object): Promise<object>;
  sync(doc: object): Promise<object[]>;
};

type Root = { sheets: Record<string, Worksheet> };

type SheetDoc = {
  update(fn: (root: Root) => void): void;
  getRoot(): Root;
  toJSON(): string;
};

const { Client, Document } = yorkie as unknown as {
  Client: new (options?: Record<string, unknown>) => YorkieClient;
  Document: new (key: string) => SheetDoc;
};

function createClient(key: string): YorkieClient {
  return new Client({
    key,
    rpcAddr: process.env.YORKIE_RPC_ADDR ?? 'http://localhost:8080',
    apiKey: process.env.YORKIE_PUBLIC_KEY,
    syncLoopDuration: 10,
    retrySyncLoopDelay: 10,
    reconnectStreamDelay: 10,
  });
}

type Collaborator = { client: YorkieClient; doc: SheetDoc; store: YorkieStore };

/** Seed: a header and three responses, unsorted by column A. */
const SEED = [
  ['h', 'hb'],
  ['3', 'c'],
  ['1', 'a'],
  ['2', 'b'],
];

async function withTwoClients(
  name: string,
  run: (a: Collaborator, b: Collaborator, tabId: string) => Promise<void>,
): Promise<void> {
  const initial = initialSpreadsheetDocument();
  const tabId = initial.tabOrder[0];
  const docKey = `append-${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const clientA = createClient(`append-a-${name}`);
  const clientB = createClient(`append-b-${name}`);
  const docA = new Document(docKey);
  const docB = new Document(docKey);

  await clientA.activate();
  await clientB.activate();
  try {
    await clientA.attach(docA, {
      initialRoot: JSON.parse(JSON.stringify(initial)),
      syncMode: SyncMode.Manual,
    });
    await clientB.attach(docB, { syncMode: SyncMode.Manual });

    const a = {
      client: clientA,
      doc: docA,
      store: new YorkieStore(docA as never, tabId),
    };
    const b = {
      client: clientB,
      doc: docB,
      store: new YorkieStore(docB as never, tabId),
    };

    for (const [r, row] of SEED.entries()) {
      for (const [c, v] of row.entries()) {
        await a.store.set({ r: r + 1, c: c + 1 }, { v });
      }
    }
    await syncClients(a, b);

    await run(a, b, tabId);
  } finally {
    await Promise.allSettled([clientA.detach(docA), clientB.detach(docB)]);
    await Promise.allSettled([clientA.deactivate(), clientB.deactivate()]);
  }
}

// 4 rounds, as in `two-user-yorkie.ts`: push, pull, push resolutions, pull.
async function syncClients(a: Collaborator, b: Collaborator): Promise<void> {
  for (let round = 0; round < 4; round++) {
    await a.client.sync(a.doc);
    await b.client.sync(b.doc);
  }
}

/** Appends `rows` (values by visual column, as of this replica) on `tabId`. */
function append(c: Collaborator, tabId: string, rows: string[][]): void {
  c.doc.update((root) => {
    const ws = root.sheets[tabId];
    const colIds = [...ws.colOrder];
    appendWorksheetRows(
      ws,
      rows.map((row) =>
        Object.fromEntries(
          row.map((v, i): [string, Cell] => [colIds[i], { v }]),
        ),
      ),
    );
  });
}

/** Every non-empty row of the tab, read by column id, as plain JSON. */
function readAll(c: Collaborator, tabId: string): string[][] {
  const ws = (JSON.parse(c.doc.toJSON()) as Root).sheets[tabId];
  return readWorksheetRowsByColumnIds(ws, ws.colOrder);
}

/** Replays `Sheet.sortFilterByColumn`'s store calls on rows 2..4, by column A. */
async function sortSeedRows(store: YorkieStore): Promise<void> {
  const range: Range = [
    { r: 2, c: 1 },
    { r: 4, c: 2 },
  ];
  const grid = await store.getGrid(range);
  const rows = [2, 3, 4].map((r) =>
    [1, 2].map((c) => grid.get(toSref({ r, c }))),
  );
  rows.sort((x, y) => Number(x[0]?.v) - Number(y[0]?.v));

  const sorted = new Map<string, Cell>();
  rows.forEach((row, i) =>
    row.forEach((cell, c) => {
      if (cell) sorted.set(toSref({ r: i + 2, c: c + 1 }), cell);
    }),
  );
  await store.deleteRange(range);
  await store.setGrid(sorted);
}

async function expectConverged(
  a: Collaborator,
  b: Collaborator,
  tabId: string,
  expected: string[][],
): Promise<void> {
  await syncClients(a, b);
  expect(readAll(a, tabId)).toEqual(readAll(b, tabId));
  expect(readAll(a, tabId)).toEqual(expected);
}

test(
  'Yorkie append: two concurrent appends both survive',
  { skip: !shouldRunYorkieCases },
  () =>
    withTwoClients('append-append', async (a, b, tabId) => {
      append(a, tabId, [['4', 'd']]);
      append(b, tabId, [['5', 'e']]);
      await syncClients(a, b);

      const rows = readAll(a, tabId);
      expect(rows).toEqual(readAll(b, tabId));
      expect(rows.slice(0, 4)).toEqual(SEED);
      // Both inserted after the same row id; CRDT order decides which first.
      expect(rows.slice(4).map((row) => row.join()).sort()).toEqual([
        '4,d',
        '5,e',
      ]);
    }),
);

test(
  'Yorkie append: append vs concurrent sort of the same range',
  { skip: !shouldRunYorkieCases },
  () =>
    withTwoClients('append-sort', async (a, b, tabId) => {
      append(a, tabId, [['0', 'z']]);
      await sortSeedRows(b.store);
      await expectConverged(a, b, tabId, [
        ['h', 'hb'],
        ['1', 'a'],
        ['2', 'b'],
        ['3', 'c'],
        ['0', 'z'],
      ]);
    }),
);

test(
  'Yorkie append: append vs concurrent row insert',
  { skip: !shouldRunYorkieCases },
  () =>
    withTwoClients('append-insert', async (a, b, tabId) => {
      append(a, tabId, [['4', 'd']]);
      await b.store.shiftCells('row', 3, 1);
      await b.store.set({ r: 3, c: 1 }, { v: 'ins' });
      await expectConverged(a, b, tabId, [
        ['h', 'hb'],
        ['3', 'c'],
        ['ins', ''],
        ['1', 'a'],
        ['2', 'b'],
        ['4', 'd'],
      ]);
    }),
);

test(
  'Yorkie append: append vs concurrent delete of the row it inserts after',
  { skip: !shouldRunYorkieCases },
  () =>
    withTwoClients('append-delete-anchor', async (a, b, tabId) => {
      append(a, tabId, [['4', 'd']]);
      await b.store.shiftCells('row', 4, -1);
      await expectConverged(a, b, tabId, [
        ['h', 'hb'],
        ['3', 'c'],
        ['1', 'a'],
        ['4', 'd'],
      ]);
    }),
);

test(
  'Yorkie append: append vs concurrent delete of a middle row',
  { skip: !shouldRunYorkieCases },
  () =>
    withTwoClients('append-delete-middle', async (a, b, tabId) => {
      append(a, tabId, [
        ['4', 'd'],
        ['5', 'e'],
      ]);
      await b.store.shiftCells('row', 2, -1);
      await expectConverged(a, b, tabId, [
        ['h', 'hb'],
        ['1', 'a'],
        ['2', 'b'],
        ['4', 'd'],
        ['5', 'e'],
      ]);
    }),
);

test(
  'Yorkie append: two concurrent column appends both survive',
  { skip: !shouldRunYorkieCases },
  () =>
    withTwoClients('append-columns', async (a, b, tabId) => {
      let fromA: string[] = [];
      let fromB: string[] = [];
      a.doc.update((root) => {
        fromA = appendWorksheetColumns(root.sheets[tabId], 1);
      });
      b.doc.update((root) => {
        fromB = appendWorksheetColumns(root.sheets[tabId], 2);
      });
      await syncClients(a, b);

      const order = (JSON.parse(a.doc.toJSON()) as Root).sheets[tabId].colOrder;
      expect(order).toEqual(
        (JSON.parse(b.doc.toJSON()) as Root).sheets[tabId].colOrder,
      );
      // The seeded columns stay first; all three new ids follow them.
      expect(order).toHaveLength(5);
      expect(order.slice(2).sort()).toEqual([...fromA, ...fromB].sort());
    }),
);
