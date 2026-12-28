/**
 * The spreadsheet Export menu, over a real Yorkie document and the real
 * exporters: only the browser download is replaced.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import yorkie from "@yorkie-js/sdk";
import { toast } from "sonner";
import { setLocale, DEFAULT_LOCALE } from "@wafflebase/core/i18n";
import {
  createWorksheet,
  importXlsxWorkbook,
  writeWorksheetCell,
  type SpreadsheetDocument,
} from "@wafflebase/sheets";
import { TooltipProvider } from "@/components/ui/tooltip";
import { HeaderPlacementContext } from "@/components/header-placement";
import {
  DropdownMenu,
  DropdownMenuContent,
} from "@/components/ui/dropdown-menu";

const downloadBlob = vi.fn();

vi.mock("@/app/docs/export-utils", async () => ({
  ...(await vi.importActual<typeof import("@/app/docs/export-utils")>(
    "@/app/docs/export-utils",
  )),
  downloadBlob,
}));

const { SheetExportButton } = await import(
  "@/app/spreadsheet/sheet-export-button"
);
// The button loads this on first use, which can outlast `waitFor` on a cold
// module graph.
const { exportCsvAndDownload } = await import(
  "@/app/spreadsheet/sheet-export-actions"
);

function makeRoot(change?: (root: SpreadsheetDocument) => void) {
  const ws = createWorksheet();
  writeWorksheetCell(ws, { r: 1, c: 1 }, { v: "이름" });
  writeWorksheetCell(ws, { r: 2, c: 1 }, { v: "7" });
  const doc = new yorkie.Document<SpreadsheetDocument>("sheet-export");
  doc.update((root) => {
    root.tabs = {
      s: { id: "s", name: "Plan", type: "sheet" },
      d: { id: "d", name: "Warehouse", type: "datasource" },
    };
    root.tabOrder = ["s", "d"];
    root.sheets = { s: ws };
  });
  if (change) doc.update((root) => change(root as SpreadsheetDocument));
  return doc.getRoot() as unknown as SpreadsheetDocument;
}

function renderButton(root: SpreadsheetDocument | null, activeTabId = "s") {
  render(
    <TooltipProvider>
      <SheetExportButton root={root} activeTabId={activeTabId} title="Budget" />
    </TooltipProvider>,
  );
}

// Radix opens on the full pointer sequence, not on a synthetic click.
function openMenu() {
  const trigger = screen.getByLabelText("Export spreadsheet");
  for (const type of ["pointerdown", "pointerup", "click"]) {
    fireEvent(
      trigger,
      new PointerEvent(type, { bubbles: true, cancelable: true, button: 0 }),
    );
  }
}

async function choose(label: string) {
  openMenu();
  fireEvent.click(await screen.findByText(label));
}

describe("SheetExportButton", () => {
  beforeEach(() => downloadBlob.mockReset());
  afterEach(() => {
    vi.restoreAllMocks();
    setLocale(DEFAULT_LOCALE);
  });

  it("downloads the workbook as .xlsx and says what is missing", async () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("t");
    renderButton(
      makeRoot((root) => {
        root.sheets.s.conditionalFormats = [{ id: "c" } as never];
        writeWorksheetCell(root.sheets.s, { r: 3, c: 1 }, {
          f: "=COUNTUNIQUE(A1:A2)",
          v: "2",
        });
      }),
    );
    await choose("Excel (.xlsx)");

    await waitFor(() => expect(success).toHaveBeenCalled());
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string];
    expect(name).toBe("Budget.xlsx");
    const [plan, ...others] = await importXlsxWorkbook(
      await blob.arrayBuffer(),
    );
    expect(plan.name).toBe("Plan");
    expect(others).toHaveLength(0);
    expect(success.mock.calls[0][1]?.description).toBe(
      "Not in the file: 1 conditional formatting rule, 1 data source tab. Saved as values: 1 formula.",
    );
  });

  it("downloads the current tab as .csv", async () => {
    const success = vi.spyOn(toast, "success").mockReturnValue("t");
    renderButton(makeRoot());
    await choose("CSV, current tab (.csv)");

    await waitFor(() => expect(success).toHaveBeenCalled());
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string];
    expect(name).toBe("Budget - Plan.csv");
    // `Blob.text()` strips the byte order mark, so read the bytes.
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toBe("이름\r\n7\r\n");
    expect(success.mock.calls[0][1]?.description).toBeUndefined();
  });

  it("finishes the CSV of a tab deleted meanwhile", async () => {
    const ws = createWorksheet();
    writeWorksheetCell(ws, { r: 1, c: 1 }, { v: "x" });
    const root: SpreadsheetDocument = {
      tabs: { s: { id: "s", name: "Plan", type: "sheet" } },
      tabOrder: ["s"],
      sheets: { s: ws },
    };
    const exporting = exportCsvAndDownload(root, "s", "Budget");
    delete root.tabs.s;
    delete root.sheets.s;
    await exporting;
    expect(downloadBlob.mock.calls[0][1]).toBe("Budget - Plan.csv");
  });

  it("disables CSV on a tab that has no cells", async () => {
    renderButton(makeRoot(), "d");
    openMenu();
    const csv = await screen.findByText("CSV, current tab (.csv)");
    expect(csv.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.getByText("Excel (.xlsx)").getAttribute("aria-disabled"),
    ).toBeNull();
  });

  it("is disabled until the document has loaded", () => {
    renderButton(null);
    expect(
      screen.getByLabelText<HTMLButtonElement>("Export spreadsheet").disabled,
    ).toBe(true);
  });

  it("reports a failure and can be used again", async () => {
    const error = vi.spyOn(toast, "error").mockReturnValue("t");
    vi.spyOn(console, "error").mockImplementation(() => {});
    downloadBlob.mockImplementationOnce(() => {
      throw new Error("disk on fire");
    });
    renderButton(makeRoot());
    await choose("Excel (.xlsx)");

    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(error.mock.calls[0][0]).toBe(
      'Couldn\'t export "Budget". Try again.',
    );
    await waitFor(() =>
      expect(
        screen.getByLabelText<HTMLButtonElement>("Export spreadsheet").disabled,
      ).toBe(false),
    );
  });

  it("is a labelled group of rows in the phone menu, in Korean", () => {
    setLocale("ko");
    render(
      <DropdownMenu open>
        <DropdownMenuContent>
          <HeaderPlacementContext.Provider value="menu">
            <SheetExportButton root={makeRoot()} activeTabId="s" title="" />
          </HeaderPlacementContext.Provider>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    expect(screen.getByRole("group", { name: "내보내기" })).toBeTruthy();
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(["Excel (.xlsx)", "CSV, 현재 탭 (.csv)"]);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
