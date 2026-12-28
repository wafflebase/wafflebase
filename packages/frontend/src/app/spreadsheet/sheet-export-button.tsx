import { useId } from "react";
import { IconDownload, IconFileDownload, IconLoader2 } from "@tabler/icons-react";
import type { SpreadsheetDocument, XlsxExportReport } from "@wafflebase/sheets";
import { toast } from "sonner";
import { userFacingError } from "@/api/http-error";
import {
  HEADER_CONTROL_SIZE,
  useHeaderBusy,
  useHeaderPlacement,
} from "@/components/header-placement";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { sheetExportMessages } from "./sheet-export.messages";

interface SheetExportButtonProps {
  /** The live document root, or null until it has loaded. */
  root: SpreadsheetDocument | null;
  activeTabId: string | null;
  title: string;
}

/** Long enough to read a list of what the file does not have. */
const REPORT_TOAST_MS = 12_000;

/** What the toast adds after an export that is not a full copy. */
function describeReport(report: XlsxExportReport): string | undefined {
  const m = sheetExportMessages();
  const items = m.items;
  type Counts = Array<[number, (n: number) => string]>;
  const present = (counts: Counts) =>
    counts.filter(([n]) => n > 0).map(([n, text]) => text(n));
  const leftOut = present([
    [report.charts, items.charts],
    [report.images, items.images],
    [report.shapes, items.shapes],
    [report.comments, items.comments],
    [report.conditionalFormats, items.conditionalFormats],
    [report.hyperlinks, items.hyperlinks],
    [report.dataValidations, items.dataValidations],
    [report.filters, items.filters],
    [report.tabs.length, items.tabs],
    [report.cellsOutsideGrid, items.cellsOutsideGrid],
    [report.truncatedCells, items.truncatedCells],
    [report.merges, items.merges],
  ]);
  if (report.emptyCellFormats) leftOut.push(items.emptyCellFormats);

  const sentences: string[] = [];
  if (leftOut.length > 0) sentences.push(m.leftOut(leftOut));
  const asValues = present([
    [report.formulas, items.formulas],
    [report.pivotTables, items.pivotTables],
  ]);
  if (asValues.length > 0) sentences.push(m.asValues(asValues));
  if (report.renamedSheets.length > 0) {
    sentences.push(m.renamed(report.renamedSheets.length));
  }
  return sentences.join(" ") || undefined;
}

/**
 * Header "Export" menu for the spreadsheet editor, laid out like the docs one:
 * the whole workbook as Excel, or the current tab as CSV. A data source or
 * lakehouse tab has no cells of its own, so CSV is disabled there.
 */
export function SheetExportButton({
  root,
  activeTabId,
  title,
}: SheetExportButtonProps) {
  const [exporting, setExporting] = useHeaderBusy("sheet-export");
  const placement = useHeaderPlacement();
  // Inset in the menu so the rows line up with its checked panel rows.
  const inMenu = placement === "menu";
  const labelId = useId();
  const m = sheetExportMessages();

  const isSheetTab = (id: string) =>
    (root?.tabs[id]?.type ?? "sheet") === "sheet" && !!root?.sheets[id];

  const runExport = async (kind: "xlsx" | "csv") => {
    if (!root || exporting) return;
    setExporting(true);
    const name = title || m.fallbackTitle;
    let toastId: string | number | undefined;
    const onProgress = (done: number, total: number) => {
      if (total === 0) return;
      toastId = toast.loading(m.exporting(name), {
        id: toastId,
        description: m.progress(done, total),
      });
    };
    try {
      // Loaded on first use: few visits to a sheet export it.
      const actions = await import("./sheet-export-actions");
      let description: string | undefined;
      if (kind === "xlsx") {
        description = describeReport(
          await actions.exportXlsxAndDownload(root, name, onProgress),
        );
      } else if (activeTabId) {
        await actions.exportCsvAndDownload(root, activeTabId, name, onProgress);
      }
      // `description` is passed even when empty: it replaces the progress.
      toast.success(m.exported(name), {
        id: toastId,
        description,
        duration: description ? REPORT_TOAST_MS : undefined,
      });
    } catch (err) {
      console.error(`${kind.toUpperCase()} export failed`, err);
      toast.error(userFacingError(err, m.failed(name)), {
        id: toastId,
        description: undefined,
      });
    } finally {
      setExporting(false);
    }
  };

  // The menu placement has no trigger to disable, so the rows carry it.
  const unavailable = !root || exporting;
  const formats = (
    <>
      <DropdownMenuItem
        className="cursor-pointer"
        inset={inMenu}
        disabled={unavailable || !root.tabOrder.some(isSheetTab)}
        onSelect={() => runExport("xlsx")}
      >
        <IconFileDownload size={16} />
        Excel (.xlsx)
      </DropdownMenuItem>
      <DropdownMenuItem
        className="cursor-pointer"
        inset={inMenu}
        disabled={unavailable || !activeTabId || !isSheetTab(activeTabId)}
        onSelect={() => runExport("csv")}
      >
        <IconFileDownload size={16} />
        {m.csv}
      </DropdownMenuItem>
    </>
  );

  // On a phone the formats are rows of the header's More menu, as in docs.
  if (inMenu) {
    return (
      <>
        {/* Hidden when it would open the menu or follow another one. */}
        <DropdownMenuSeparator className="first:hidden [[role=separator]+&]:hidden" />
        <DropdownMenuGroup aria-labelledby={labelId}>
          <DropdownMenuLabel inset id={labelId}>
            {m.export}
          </DropdownMenuLabel>
          {formats}
        </DropdownMenuGroup>
      </>
    );
  }

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={unavailable}
              aria-label={m.exportSpreadsheet}
              className={`focus-ring inline-flex ${HEADER_CONTROL_SIZE} cursor-pointer items-center justify-center rounded-md border hover:bg-muted disabled:pointer-events-none disabled:opacity-50`}
            >
              {exporting ? (
                <IconLoader2 size={16} className="animate-spin" />
              ) : (
                <IconDownload size={16} />
              )}
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{m.export}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end">{formats}</DropdownMenuContent>
    </DropdownMenu>
  );
}
