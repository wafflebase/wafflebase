// @vitest-environment dom-free
import { describe, it, expect, beforeEach } from "vitest";
import yorkie from "@yorkie-js/sdk";
import { createWorksheet } from "@wafflebase/sheets";
import { YorkieStore } from "./yorkie-store";
import type { SpreadsheetDocument } from "@/types/worksheet";
import type { UserPresence } from "@/types/users";

const TabA = "tab-1-aaa";

function createDoc() {
  const doc = new yorkie.Document<SpreadsheetDocument, UserPresence>(
    "sheet-dependants-test",
  );
  doc.update((root) => {
    root.tabs = { [TabA]: { id: TabA, name: "Sheet1", type: "sheet" } };
    root.tabOrder = [TabA];
    root.sheets = { [TabA]: createWorksheet() };
  });
  return doc;
}

describe("YorkieStore buildDependantsMap", () => {
  let store: YorkieStore;

  beforeEach(() => {
    store = new YorkieStore(createDoc(), TabA);
  });

  // An absolute reference must key the same precedent as a plain one, or
  // the calculator never reaches its dependant when the precedent changes.
  it("keys absolute references by their plain sref", async () => {
    await store.set({ r: 1, c: 1 }, { v: "1" });
    await store.set({ r: 1, c: 2 }, { f: "=$A$1+A$1+$A1" });
    await store.set({ r: 2, c: 2 }, { f: "=SUM($A$1:$A$2)" });

    const dependants = await store.buildDependantsMap([]);

    expect([...dependants.keys()].sort()).toEqual(["A1", "A2"]);
    expect([...dependants.get("A1")!].sort()).toEqual(["B1", "B2"]);
  });

  it("keys absolute references by their plain sref inside a batch", async () => {
    store.beginBatch();
    await store.set({ r: 1, c: 2 }, { f: "=$A$1*2" });

    const dependants = await store.buildDependantsMap([]);
    store.endBatch();

    expect([...dependants.keys()]).toEqual(["A1"]);
  });
});
