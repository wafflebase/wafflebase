// @vitest-environment dom-free
import { afterEach, describe, expect, it, vi } from "vitest";
import yorkie from "@yorkie-js/sdk";
import {
  AxisIndex,
  createSpreadsheetDocument,
  createWorksheet,
  isSparseWorksheet,
  storedAxisOrder,
  toSref,
  type Worksheet,
} from "@wafflebase/sheets";
import { YorkieStore } from "@/app/spreadsheet/yorkie-store";
import type { SpreadsheetDocument } from "@/types/worksheet";
import type { UserPresence } from "@/types/users";

/**
 * `YorkieStore` over a sparse axis, and the freshness of `getAxisIndex` over
 * both kinds. See docs/design/sheets/sparse-axis.md. Detached documents: what
 * two real clients agree on is in `yorkie-sparse-concurrency.test.ts`.
 */

const Tab = "tab-1";
const LastRow = 1_000_000;

function createDoc(ws?: Partial<Worksheet>) {
  const doc = new yorkie.Document<SpreadsheetDocument, UserPresence>("sparse");
  const initial = createSpreadsheetDocument({ worksheet: createWorksheet(ws) });
  doc.update((root) => {
    Object.assign(root, JSON.parse(JSON.stringify(initial)));
  });
  doc.clearHistory();
  return doc;
}

type Doc = ReturnType<typeof createDoc>;

const sheetOf = (doc: Doc) => doc.getRoot().sheets[Tab];

/** Column A from row 1, "" for a blank. */
async function columnA(store: YorkieStore, count: number): Promise<string[]> {
  const grid = await store.getGrid([
    { r: 1, c: 1 },
    { r: count, c: 1 },
  ]);
  return Array.from(
    { length: count },
    (_, i) => grid.get(toSref({ r: i + 1, c: 1 }))?.v ?? "",
  );
}

async function fill(store: YorkieStore, count: number): Promise<void> {
  await store.setGrid(
    new Map(
      Array.from({ length: count }, (_, i) => [
        toSref({ r: i + 1, c: 1 }),
        { v: String(i + 1) },
      ]),
    ),
  );
}

/** What a fresh read of the order says, against what the store answers. */
function expectFresh(store: YorkieStore, doc: Doc): void {
  for (const axis of ["row", "column"] as const) {
    const actual = store.getAxisIndex(axis);
    const expected = AxisIndex.from(sheetOf(doc), axis);
    expect(actual.length).toBe(expected.length);
    expect(actual.slice(1, 30)).toEqual(expected.slice(1, 30));
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("YorkieStore on a sparse worksheet", () => {
  it("writes at the last row without storing an order", async () => {
    const doc = createDoc({ axisVersion: 2 });
    const store = new YorkieStore(doc, Tab);
    const ref = { r: LastRow, c: 500 };

    await store.set(ref, { v: "far" });
    store.ensureAxisOrder(LastRow, 500);

    expect([...sheetOf(doc).rowAxis!]).toEqual([]);
    expect([...sheetOf(doc).colAxis!]).toEqual([]);
    expect(Object.keys(sheetOf(doc).cells)).toEqual(["r_1000000|c_500"]);
    expect(await store.get(ref)).toEqual({ v: "far" });
    expect(await store.has(ref)).toBe(true);
    expect(await store.getUsedBounds()).toEqual([ref, ref]);
    expect(await store.getGrid([ref, ref])).toEqual(
      new Map([[toSref(ref), { v: "far" }]]),
    );

    expect(await store.delete(ref)).toBe(true);
    expect(await store.has(ref)).toBe(false);
  });

  it("flushes a batch at the last row without storing an order", async () => {
    const doc = createDoc({ axisVersion: 2 });
    const store = new YorkieStore(doc, Tab);

    store.beginBatch();
    await store.set({ r: LastRow, c: 1 }, { v: "a" });
    await store.set({ r: 7, c: 2 }, { v: "b" });
    store.endBatch();

    expect([...sheetOf(doc).rowAxis!]).toEqual([]);
    expect(await store.get({ r: LastRow, c: 1 })).toEqual({ v: "a" });
    expect(await store.get({ r: 7, c: 2 })).toEqual({ v: "b" });
  });

  it("opens no document update to cover a selection", () => {
    const doc = createDoc({ axisVersion: 2 });
    const store = new YorkieStore(doc, Tab);
    const update = vi.spyOn(doc, "update");
    store.ensureAxisOrder(LastRow, 500);
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "insert",
      edit: (s: YorkieStore) => s.shiftCells("row", 3, 2),
      after: ["1", "2", "", "", "3", "4", "5", "6"],
    },
    {
      name: "range delete",
      edit: (s: YorkieStore) => s.shiftCells("row", 2, -3),
      after: ["1", "5", "6", "", "", "", "", ""],
    },
    {
      name: "move down",
      edit: (s: YorkieStore) => s.moveCells("row", 2, 2, 6),
      after: ["1", "4", "5", "2", "3", "6", "", ""],
    },
    {
      name: "move up",
      edit: (s: YorkieStore) => s.moveCells("row", 5, 1, 2),
      after: ["1", "5", "2", "3", "4", "6", "", ""],
    },
  ])("applies, undoes and redoes a row $name", async ({ edit, after }) => {
    const doc = createDoc({ axisVersion: 2 });
    const store = new YorkieStore(doc, Tab);
    await fill(store, 6);
    const before = await columnA(store, 8);
    // Resolved up front, so each step below has an old index to outgrow.
    store.getAxisIndex("row");

    await edit(store);
    expect(await columnA(store, 8)).toEqual(after);
    expectFresh(store, doc);

    const undone = await store.undo();
    expect(undone.success).toBe(true);
    expect(undone.selection?.selectionType).toBe("row");
    expect(await columnA(store, 8)).toEqual(before);
    expectFresh(store, doc);

    const redone = await store.redo();
    expect(redone.success).toBe(true);
    expect(redone.selection?.selectionType).toBe("row");
    expect(await columnA(store, 8)).toEqual(after);
    expectFresh(store, doc);
  });

  it("stores one entry for a large delete of untouched rows", async () => {
    const doc = createDoc({ axisVersion: 2 });
    const store = new YorkieStore(doc, Tab);
    await store.set({ r: 500_000, c: 1 }, { v: "x" });

    await store.shiftCells("row", 10, -1000);

    expect([...sheetOf(doc).rowAxis!]).toEqual(["-10-1009"]);
    expect(await store.get({ r: 499_000, c: 1 })).toEqual({ v: "x" });
  });

  it("edits columns alike", async () => {
    const doc = createDoc({ axisVersion: 2 });
    const store = new YorkieStore(doc, Tab);
    await store.set({ r: 1, c: 5 }, { v: "x" });

    await store.shiftCells("column", 2, 2);
    expect(await store.get({ r: 1, c: 7 })).toEqual({ v: "x" });
    await store.shiftCells("column", 1, -3);
    expect(await store.get({ r: 1, c: 4 })).toEqual({ v: "x" });
    await store.undo();
    await store.undo();
    expect(await store.get({ r: 1, c: 5 })).toEqual({ v: "x" });
    expectFresh(store, doc);
  });
});

describe("YorkieStore switching a worksheet to a sparse axis", () => {
  it("writes and undoes the last row at once, keeping what was there", async () => {
    const doc = createDoc();
    const store = new YorkieStore(doc, Tab);
    await fill(store, 6);
    const before = store.getAxisIndex("row").slice(1, 6);

    await store.set({ r: LastRow, c: 1 }, { v: "far" });
    expect(isSparseWorksheet(sheetOf(doc))).toBe(true);
    expect(sheetOf(doc).rowAxis).toHaveLength(6);
    expect(store.getAxisIndex("row").slice(1, 6)).toEqual(before);
    expect(await columnA(store, 6)).toEqual(["1", "2", "3", "4", "5", "6"]);

    // Only the write is on the stack, not the switch or anything older.
    await store.undo();
    expect(await store.get({ r: LastRow, c: 1 })).toBeUndefined();
    expect(isSparseWorksheet(sheetOf(doc))).toBe(true);
    expect(store.canUndo()).toBe(false);
    await store.redo();
    expect(await store.get({ r: LastRow, c: 1 })).toEqual({ v: "far" });
    expectFresh(store, doc);
  });

  it.each([
    ["an open tab that cannot read the format", { username: "old" }, false],
    ["one that can", { username: "new", readsSparseAxis: true }, true],
    ["an API client, which has no user", {}, true],
  ])("asks its peers first: %s", async (_, presence, sparse) => {
    const doc = createDoc();
    const store = new YorkieStore(doc, Tab);
    vi.spyOn(doc, "getOthersPresences").mockReturnValue([
      { clientID: "peer", presence: presence as UserPresence },
    ]);
    await store.set({ r: 12_000, c: 1 }, { v: "far" });
    expect(isSparseWorksheet(sheetOf(doc))).toBe(sparse);
    expect(storedAxisOrder(sheetOf(doc), "row")).toHaveLength(
      sparse ? 0 : 12_000,
    );
    expect(await store.get({ r: 12_000, c: 1 })).toEqual({ v: "far" });
  });

  it("leaves a worksheet dense for writes near its rows", async () => {
    const doc = createDoc();
    const store = new YorkieStore(doc, Tab);
    await store.set({ r: 200, c: 30 }, { v: "x" });
    await store.set({ r: 10_200, c: 1 }, { v: "x" });
    expect(isSparseWorksheet(sheetOf(doc))).toBe(false);
    expect(sheetOf(doc).rowOrder).toHaveLength(10_200);
    expect(store.canUndo()).toBe(true);
  });

  const far: Record<string, (store: YorkieStore) => Promise<unknown>> = {
    paste: (s) =>
      s.setGrid(new Map([["A1", { v: "a" }], [`B${LastRow}`, { v: "b" }]])),
    batch: async (s) => {
      s.beginBatch();
      await s.set({ r: LastRow, c: 1 }, { v: "x" });
      s.endBatch();
    },
    insert: (s) => s.shiftCells("row", LastRow, 1),
    move: (s) => s.moveCells("row", 2, 1, LastRow),
    column: (s) => s.set({ r: 1, c: 18_000 }, { v: "x" }),
  };
  it.each(Object.keys(far))("switches for a far %s, which can be undone", async (kind) => {
    const doc = createDoc();
    const store = new YorkieStore(doc, Tab);
    await fill(store, 3);
    await far[kind](store);
    expect(isSparseWorksheet(sheetOf(doc))).toBe(true);
    expect(store.canUndo()).toBe(true);
    await store.undo();
    expect(isSparseWorksheet(sheetOf(doc))).toBe(true);
    expect(await columnA(store, 4)).toEqual(["1", "2", "3", ""]);
    expectFresh(store, doc);
  });

  it("does not switch for a far clear", async () => {
    const doc = createDoc();
    const store = new YorkieStore(doc, Tab);
    await store.setGrid(new Map([[`A${LastRow}`, {}]]));
    await store.set({ r: LastRow, c: 1 }, {});
    expect(isSparseWorksheet(sheetOf(doc))).toBe(false);
  });

  it("keeps the undo stack when a sparse tab is added", async () => {
    const doc = createDoc();
    const store = new YorkieStore(doc, Tab);
    await store.set({ r: 1, c: 1 }, { v: "x" });
    doc.update((root) => {
      root.sheets["tab-2"] = createWorksheet({ axisVersion: 2 });
    });
    await store.undo();
    expect(store.canUndo()).toBe(true);
  });
});

describe.each([
  { kind: "dense", ws: {} },
  { kind: "sparse", ws: { axisVersion: 2 as const } },
])("YorkieStore.getAxisIndex on a $kind worksheet", ({ ws }) => {
  it("returns one object, read once, across typing and cursor moves", async () => {
    const doc = createDoc(ws);
    const store = new YorkieStore(doc, Tab);
    await fill(store, 6);
    const rows = store.getAxisIndex("row");
    const cols = store.getAxisIndex("column");
    const from = vi.spyOn(AxisIndex, "from");

    for (let r = 1; r <= 6; r++) {
      await store.set({ r, c: 1 }, { v: `edit ${r}` });
      store.updateSelection(null, [], { r, c: 1 });
      expect(store.getAxisIndex("row")).toBe(rows);
      expect(store.getAxisIndex("column")).toBe(cols);
    }
    await store.setDimensionSize("row", 2, 40);
    await store.delete({ r: 1, c: 1 });
    expect(store.getAxisIndex("row")).toBe(rows);
    expect(from).not.toHaveBeenCalled();
  });

  it("follows edits made outside the store", async () => {
    const doc = createDoc(ws);
    const store = new YorkieStore(doc, Tab);
    await fill(store, 6);
    const rows = store.getAxisIndex("row");

    // Another tab, then this one, then the whole worksheet.
    doc.update((root) => {
      root.tabs[Tab].name = "Renamed";
    });
    expect(store.getAxisIndex("row")).toBe(rows);

    await new YorkieStore(doc, Tab).shiftCells("row", 2, 1);
    expect(store.getAxisIndex("row")).not.toBe(rows);
    expectFresh(store, doc);

    doc.update((root) => {
      root.sheets[Tab] = createWorksheet({
        ...ws,
        ["axisVersion" in ws ? "rowAxis" : "rowOrder"]: ["rz", "ry"],
      });
    });
    expect(store.getAxisIndex("row").slice(1, 2)).toEqual(["rz", "ry"]);
  });

  it("is current for a subscriber that runs before the store's own", async () => {
    const doc = createDoc(ws);
    const seen: Array<string | undefined> = [];
    doc.subscribe((e) => {
      if (e.type === "local-change") {
        seen.push(store.getAxisIndex("row").idAt(2));
      }
    });
    const store = new YorkieStore(doc, Tab);
    await fill(store, 4);
    const second = store.getAxisIndex("row").idAt(2);

    await store.shiftCells("row", 2, 1);
    expect(seen.at(-1)).not.toBe(second);
    expect(seen.at(-1)).toBe(AxisIndex.from(sheetOf(doc), "row").idAt(2));
  });

  it("is current when an earlier subscriber edits during the event", async () => {
    const doc = createDoc(ws);
    let nested = true;
    doc.subscribe((e) => {
      if (e.type !== "local-change" || nested) return;
      nested = true;
      store.getAxisIndex("row");
      // The store hears of this insert before the edit that caused it.
      doc.update((root) => {
        storedAxisOrder(root.sheets[Tab], "row")!.splice(0, 0, "rnest");
      });
    });
    const store = new YorkieStore(doc, Tab);
    await fill(store, 4);
    store.getAxisIndex("row");
    nested = false;

    await store.set({ r: 1, c: 1 }, { v: "typed" });
    expect(nested).toBe(true);
    expectFresh(store, doc);
  });

  it("is current when the store misses an event", async () => {
    const doc = createDoc(ws);
    const store = new YorkieStore(doc, Tab);
    await fill(store, 4);
    store.getAxisIndex("row");

    const publish = vi.spyOn(doc, "publish").mockImplementation(() => {});
    await store.shiftCells("row", 2, 1);
    publish.mockRestore();
    await store.set({ r: 1, c: 1 }, { v: "typed" });

    expectFresh(store, doc);
  });

  it("follows a remote change, and keeps the object when it is a cell", async () => {
    type Internals = {
      setActor(id: string): void;
      localChanges: unknown[];
      applyChanges(changes: unknown[], source: string): void;
    };
    const a = createDoc(ws);
    const storeA = new YorkieStore(a, Tab);
    await fill(storeA, 6);
    const b = new yorkie.Document<SpreadsheetDocument, UserPresence>("sparse");
    (b as unknown as Internals).setActor("0000000000000000000000bb");
    let sent = 0;
    const deliver = () => {
      const changes = (a as unknown as Internals).localChanges;
      (b as unknown as Internals).applyChanges(changes.slice(sent), "remote");
      sent = changes.length;
    };
    deliver();

    const storeB = new YorkieStore(b, Tab);
    expect(await columnA(storeB, 6)).toEqual(["1", "2", "3", "4", "5", "6"]);
    const rows = storeB.getAxisIndex("row");

    await storeA.set({ r: 2, c: 1 }, { v: "two" });
    deliver();
    expect(storeB.getAxisIndex("row")).toBe(rows);

    await storeA.shiftCells("row", 3, 1);
    deliver();
    expect(storeB.getAxisIndex("row")).not.toBe(rows);
    expectFresh(storeB, b);
    expect(await columnA(storeB, 7)).toEqual(["1", "two", "", "3", "4", "5", "6"]);

    // A keystroke of B's own directly after a peer moved the rows.
    await storeA.shiftCells("row", 1, -1);
    deliver();
    await storeB.set({ r: 1, c: 2 }, { v: "own" });
    expectFresh(storeB, b);
    expect(await columnA(storeB, 6)).toEqual(["two", "", "3", "4", "5", "6"]);

    // A peer's change with an older clock than B's still counts.
    for (let i = 0; i < 20; i++) {
      await storeB.set({ r: 1, c: 2 }, { v: `own ${i}` });
    }
    const latest = storeB.getAxisIndex("row");
    expect(b.getChangeID().getLamport()).toBeGreaterThan(
      a.getChangeID().getLamport() + BigInt(5),
    );
    await storeA.shiftCells("row", 1, 1);
    deliver();
    expect(storeB.getAxisIndex("row")).not.toBe(latest);
    expectFresh(storeB, b);
  });
});
