// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import yorkie from "@yorkie-js/sdk";
import {
  createSpreadsheetDocument,
  createWorksheet,
  isSparseWorksheet,
  toSref,
} from "@wafflebase/sheets";
import { YorkieStore } from "@/app/spreadsheet/yorkie-store";
import type { SpreadsheetDocument } from "@/types/worksheet";
import type { UserPresence } from "@/types/users";
import {
  createTwoUserSpreadsheet,
  type TwoUserSpreadsheetContext,
} from "../../helpers/two-user-spreadsheet-yorkie.ts";

/**
 * The two-client cases of docs/design/sheets/sparse-axis.md ("Evidence"), on
 * sparse worksheets. Requires a Yorkie server (YORKIE_RPC_ADDR).
 */

const Rows = 14;

/** Column A down to its last value, "" for a blank row. */
async function columnA(store: YorkieStore): Promise<string[]> {
  const grid = await store.getGrid([
    { r: 1, c: 1 },
    { r: Rows, c: 1 },
  ]);
  const values = Array.from(
    { length: Rows },
    (_, i) => grid.get(toSref({ r: i + 1, c: 1 }))?.v ?? "",
  );
  while (values.at(-1) === "") values.pop();
  return values;
}

/** Both clients agree on the values and on the row IDs behind them. */
async function converged(ctx: TwoUserSpreadsheetContext): Promise<string[]> {
  const a = await columnA(ctx.storeA);
  expect(await columnA(ctx.storeB)).toEqual(a);
  const ids = ctx.storeA.getAxisIndex("row").slice(1, Rows);
  expect(ctx.storeB.getAxisIndex("row").slice(1, Rows)).toEqual(ids);
  expect(new Set(ids).size).toBe(Rows);
  return a;
}

async function withTwoUsers(
  name: string,
  filled: number,
  run: (ctx: TwoUserSpreadsheetContext) => Promise<void>,
  worksheet = createWorksheet({ axisVersion: 2 }),
): Promise<void> {
  const ctx = await createTwoUserSpreadsheet(`sparse-${name}`, worksheet);
  try {
    for (let r = 1; r <= filled; r++) {
      await ctx.storeA.set({ r, c: 1 }, { v: String(r) });
    }
    await ctx.sync();
    await run(ctx);
  } finally {
    await ctx.cleanup();
  }
}

type Edit = (store: YorkieStore) => Promise<unknown>;
const write =
  (r: number, v: string): Edit =>
  (s) =>
    s.set({ r, c: 1 }, { v });
const insertAt =
  (r: number): Edit =>
  (s) =>
    s.shiftCells("row", r, 1);
const remove =
  (from: number, to: number): Edit =>
  (s) =>
    s.shiftCells("row", from, -(to - from + 1));
const moveBefore =
  (src: number, dst: number): Edit =>
  (s) =>
    s.moveCells("row", src, 1, dst);

/** `expected` lists every order that is right: some ties go either way. */
const cases: Array<{
  name: string;
  filled: number;
  a: Edit;
  b: Edit;
  expected: string[][];
}> = [
  {
    name: "write A5 / write A9",
    filled: 0,
    a: write(5, "a"),
    b: write(9, "b"),
    expected: [["", "", "", "", "a", "", "", "", "b"]],
  },
  {
    name: "write A5 / write A5",
    filled: 0,
    a: write(5, "a"),
    b: write(5, "b"),
    expected: [
      ["", "", "", "", "a"],
      ["", "", "", "", "b"],
    ],
  },
  {
    name: "insert at 3 / insert at 7",
    filled: 10,
    a: insertAt(3),
    b: insertAt(7),
    expected: [["1", "2", "", "3", "4", "5", "6", "", "7", "8", "9", "10"]],
  },
  {
    name: "insert at 5 / insert at 5",
    filled: 10,
    a: insertAt(5),
    b: insertAt(5),
    expected: [["1", "2", "3", "4", "", "", "5", "6", "7", "8", "9", "10"]],
  },
  {
    name: "insert at 3 / edit row 8",
    filled: 10,
    a: insertAt(3),
    b: write(8, "edited"),
    expected: [["1", "2", "", "3", "4", "5", "6", "7", "edited", "9", "10"]],
  },
  {
    name: "delete 3-5 / delete 4-6",
    filled: 10,
    a: remove(3, 5),
    b: remove(4, 6),
    expected: [["1", "2", "7", "8", "9", "10"]],
  },
  {
    // Each is its client's first delete, so neither may own the only record.
    name: "delete 3 / delete 7-8",
    filled: 10,
    a: remove(3, 3),
    b: remove(7, 8),
    expected: [["1", "2", "4", "5", "6", "9", "10"]],
  },
  {
    name: "delete 5 / insert at 6",
    filled: 10,
    a: remove(5, 5),
    b: insertAt(6),
    expected: [["1", "2", "3", "4", "", "6", "7", "8", "9", "10"]],
  },
  {
    name: "move 2 before 9 / move 2 before 6",
    filled: 10,
    a: moveBefore(2, 9),
    b: moveBefore(2, 6),
    expected: [
      ["1", "3", "4", "5", "6", "7", "8", "2", "9", "10"],
      ["1", "3", "4", "5", "2", "6", "7", "8", "9", "10"],
    ],
  },
  {
    name: "move 2 before 9 / delete 2",
    filled: 10,
    a: moveBefore(2, 9),
    b: remove(2, 2),
    expected: [["1", "3", "4", "5", "6", "7", "8", "9", "10"]],
  },
];

describe.skipIf(!process.env.YORKIE_RPC_ADDR)("sparse axis, two clients", () => {
  it.each(cases)("$name", async ({ name, filled, a, b, expected }) => {
    await withTwoUsers(name, filled, async (ctx) => {
      await Promise.all([a(ctx.storeA), b(ctx.storeB)]);
      await ctx.sync();
      expect(expected).toContainEqual(await converged(ctx));
    });
  });

  it("undoing one of two identical deletes leaves the other in force", async () => {
    await withTwoUsers("undo-delete", 10, async (ctx) => {
      await Promise.all([remove(3, 5)(ctx.storeA), remove(3, 5)(ctx.storeB)]);
      await ctx.sync();
      const deleted = ["1", "2", "6", "7", "8", "9", "10"];
      expect(await converged(ctx)).toEqual(deleted);

      await ctx.storeA.undo();
      await ctx.sync();
      expect(await converged(ctx)).toEqual(deleted);

      await ctx.storeB.undo();
      await ctx.sync();
      expect(await converged(ctx)).toEqual([
        "1", "2", "3", "4", "5", "6", "7", "8", "9", "10",
      ]);
    });
  });
});

describe.skipIf(!process.env.YORKIE_RPC_ADDR)("switching a dense sheet", () => {
  const far = 1_000_000;

  it("keeps both writes when two users switch it at once", async () => {
    await withTwoUsers(
      "switch-both",
      5,
      async (ctx) => {
        await ctx.storeA.set({ r: far, c: 1 }, { v: "a" });
        await ctx.storeB.set({ r: far - 1, c: 1 }, { v: "b" });
        await ctx.sync();
        expect(await converged(ctx)).toEqual(["1", "2", "3", "4", "5"]);
        for (const store of [ctx.storeA, ctx.storeB]) {
          expect(await store.get({ r: far, c: 1 })).toEqual({ v: "a" });
          expect(await store.get({ r: far - 1, c: 1 })).toEqual({ v: "b" });
        }
      },
      createWorksheet(),
    );
  });

  it("keeps an edit to a row that was there, and drops a peer's old undo steps", async () => {
    await withTwoUsers(
      "switch-edit",
      5,
      async (ctx) => {
        await ctx.storeB.shiftCells("row", 2, 1);
        await ctx.sync();
        await ctx.storeB.set({ r: 1, c: 1 }, { v: "edited" });
        await ctx.storeA.set({ r: far, c: 1 }, { v: "a" });
        await ctx.sync();
        expect(await converged(ctx)).toEqual(["edited", "", "2", "3", "4", "5"]);
        expect(ctx.storeB.canUndo()).toBe(false);
        expect(ctx.storeA.canUndo()).toBe(true);
      },
      createWorksheet(),
    );
  });

  it("stays dense while a tab that cannot read the format is open", async () => {
    const key = `sparse-peers-${Date.now()}`;
    const open = async (presence: Partial<UserPresence>) => {
      const client = new yorkie.Client({
        rpcAddr: process.env.YORKIE_RPC_ADDR,
        apiKey: process.env.YORKIE_PUBLIC_KEY,
      });
      const doc = new yorkie.Document<SpreadsheetDocument, UserPresence>(key);
      await client.activate();
      await client.attach(doc, {
        initialRoot: JSON.parse(
          JSON.stringify(
            createSpreadsheetDocument({ worksheet: createWorksheet() }),
          ),
        ),
        initialPresence: presence as UserPresence,
      });
      return { client, doc };
    };
    const mine = await open({ username: "new", readsSparseAxis: true });
    // Attaching only queues the initial root. A second client that opens before
    // it is pushed seeds `sheets` again, which can replace the one written to.
    await mine.client.sync(mine.doc);
    const old = await open({ username: "old" });
    try {
      const store = new YorkieStore(mine.doc, "tab-1");
      const sparse = () => isSparseWorksheet(mine.doc.getRoot().sheets["tab-1"]);
      // A peer can be listed before its presence arrives, and one without a
      // user name counts as an API client.
      await expect
        .poll(() => mine.doc.getOthersPresences().map((p) => p.presence.username))
        .toEqual(["old"]);
      await store.set({ r: 11_000, c: 1 }, { v: "dense" });
      expect(sparse()).toBe(false);

      await old.client.detach(old.doc);
      await expect.poll(() => mine.doc.getOthersPresences().length).toBe(0);
      await store.set({ r: far, c: 1 }, { v: "sparse" });
      expect(sparse()).toBe(true);
      expect(await store.get({ r: 11_000, c: 1 })).toEqual({ v: "dense" });
    } finally {
      await Promise.allSettled([
        mine.client.deactivate(),
        old.client.deactivate(),
      ]);
    }
  }, 20_000);
});
