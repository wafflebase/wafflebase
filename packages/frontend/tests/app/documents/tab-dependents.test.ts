// @vitest-environment dom-free
import { describe, expect, it } from "vitest";
import { findTabDependents } from "@/app/documents/tab-dependents";
import { createWorksheet, type SpreadsheetDocument } from "@/types/worksheet";

describe("findTabDependents", () => {
  it("lists pivots and tabs with charts of the tab, but not the tab itself", () => {
    const chartOf = (sourceTabId: string) => ({
      charts: { c: { id: "c", sourceTabId } as never },
    });
    const root: SpreadsheetDocument = {
      tabs: {},
      tabOrder: ["data", "report", "other", "pivot", "db"],
      sheets: {
        data: createWorksheet(chartOf("data")),
        report: createWorksheet(chartOf("data")),
        other: createWorksheet(chartOf("other")),
        // Deleted with the tab, so its chart is not worth a mention.
        pivot: createWorksheet({
          ...chartOf("data"),
          pivotTable: { sourceTabId: "data" } as never,
        }),
      },
    };
    expect(findTabDependents(root, "data")).toEqual({
      pivots: ["pivot"],
      charts: ["report"],
    });
  });
});
