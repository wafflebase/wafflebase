import { safeWorksheetRecordValues } from "@wafflebase/sheets";
import type { SpreadsheetDocument } from "@/types/worksheet";

export type TabDependents = {
  /** Pivot tabs that read from the tab, and are deleted with it. */
  pivots: string[];
  /** Tabs with a chart of its cells. They stay; those charts lose their data. */
  charts: string[];
};

/** Ids of the other tabs that read from `tabId`, in the order of the tab bar. */
export function findTabDependents(
  root: SpreadsheetDocument,
  tabId: string,
): TabDependents {
  const pivots: string[] = [];
  const charts: string[] = [];
  for (const entry of root.tabOrder) {
    const id = String(entry);
    const sheet = root.sheets?.[id];
    if (!sheet || id === tabId) continue;
    if (sheet.pivotTable && String(sheet.pivotTable.sourceTabId) === tabId) {
      pivots.push(id);
    } else if (
      safeWorksheetRecordValues(sheet.charts).some((c) => c?.sourceTabId === tabId)
    ) {
      charts.push(id);
    }
  }
  return { pivots, charts };
}
