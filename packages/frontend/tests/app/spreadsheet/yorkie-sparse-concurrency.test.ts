// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { createWorksheet, toSref } from "@wafflebase/sheets";
import type { YorkieStore } from "@/app/spreadsheet/yorkie-store";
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
): Promise<void> {
  const ctx = await createTwoUserSpreadsheet(
    `sparse-${name}`,
    createWorksheet({ axisVersion: 2 }),
  );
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
