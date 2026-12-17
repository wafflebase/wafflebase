import { KeyboardEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { IconX } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChartType, SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import {
  NO_X_AXIS_COLUMN,
  detectChartSourceLayout,
  formatA1Range,
  getDefaultChartColumns,
  parseA1Range,
  resolveChartColumns,
} from "./chart-utils";
import { getAllChartEntries, getChartEntry } from "./charts/chart-registry";
import { chartMessages } from "./chart.messages";

/** Select value for "no X-axis column" (Radix forbids an empty item value). */
const NO_X_AXIS_OPTION = "__none__";

type ChartEditorPanelProps = {
  root: SpreadsheetDocument;
  chart: SheetChart | undefined;
  open: boolean;
  onClose: () => void;
  onUpdateChart: (chartId: string, patch: Partial<SheetChart>) => void;
  getSelectionRange: () => string | null;
};

/**
 * Renders the ChartEditorPanel component.
 */
export function ChartEditorPanel({
  root,
  chart,
  open,
  onClose,
  onUpdateChart,
  getSelectionRange,
}: ChartEditorPanelProps) {
  const [rangeInput, setRangeInput] = useState("");

  useEffect(() => {
    setRangeInput(chart?.sourceRange || "");
  }, [chart?.id, chart?.sourceRange]);

  const columnSelection = chart
    ? resolveChartColumns(root, chart)
    : { columns: [], xAxisColumn: null, seriesColumns: [] };

  if (!open || !chart) {
    return null;
  }

  const messages = chartMessages();
  const t = messages.editor;
  const entry = getChartEntry(chart.type);
  const capabilities = entry.editorCapabilities;

  const sourceTabName = root.tabs[chart.sourceTabId]?.name || chart.sourceTabId;
  const xAxisColumn = columnSelection.xAxisColumn;
  const seriesCandidates = columnSelection.columns.filter(
    (column) => column.column !== xAxisColumn,
  );
  const selectedSeries = new Set(columnSelection.seriesColumns);

  const applyRange = (nextRange: string) => {
    const parsed = parseA1Range(nextRange);
    if (!parsed) {
      toast.error(t.invalidRange);
      return;
    }

    const rowCount = parsed[1].r - parsed[0].r + 1;
    const colCount = parsed[1].c - parsed[0].c + 1;
    if (rowCount < 2 || colCount < 2) {
      toast.error(t.rangeTooSmall);
      return;
    }

    const normalizedRange = formatA1Range(parsed);
    const defaults = getDefaultChartColumns(
      parsed,
      detectChartSourceLayout(root.sheets[chart.sourceTabId], parsed),
    );

    const patch: Partial<SheetChart> = {
      sourceRange: normalizedRange,
      seriesColumns: defaults.seriesColumns,
    };
    if (defaults.xAxisColumn !== null) {
      patch.xAxisColumn = defaults.xAxisColumn;
    }

    onUpdateChart(chart.id, patch);
    setRangeInput(normalizedRange);
  };

  const handleRangeKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    applyRange(rangeInput);
  };

  const handleUseSelectionRange = () => {
    const selectionRange = getSelectionRange();
    if (!selectionRange) {
      toast.error(t.selectRangeFirst);
      return;
    }

    setRangeInput(selectionRange);
    applyRange(selectionRange);
  };

  const handleXAxisChange = (option: string) => {
    const nextXAxisColumn =
      option === NO_X_AXIS_OPTION ? NO_X_AXIS_COLUMN : option;
    const availableSeriesColumns = columnSelection.columns
      .map((column) => column.column)
      .filter((column) => column !== nextXAxisColumn);
    let nextSeriesColumns = columnSelection.seriesColumns.filter((column) =>
      availableSeriesColumns.includes(column),
    );
    if (nextSeriesColumns.length === 0) {
      nextSeriesColumns = availableSeriesColumns.slice(0, 1);
    }

    onUpdateChart(chart.id, {
      xAxisColumn: nextXAxisColumn,
      seriesColumns: nextSeriesColumns,
    });
  };

  const handleSeriesToggle = (column: string, enabled: boolean) => {
    if (!capabilities.multiSeries) {
      onUpdateChart(chart.id, { seriesColumns: [column] });
      return;
    }

    const nextSeries = new Set(columnSelection.seriesColumns);
    if (enabled) {
      nextSeries.add(column);
    } else {
      nextSeries.delete(column);
    }

    onUpdateChart(chart.id, {
      seriesColumns: Array.from(nextSeries),
    });
  };

  return (
    <aside className="absolute inset-y-0 right-0 z-20 flex w-80 flex-col overflow-hidden border-l bg-background shadow-lg">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <entry.icon size={16} className="text-primary" />
            <p className="text-sm font-semibold">{t.title}</p>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {t.source(sourceTabName)}
          </p>
        </div>
        <button
          type="button"
          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          onClick={onClose}
          aria-label={t.close}
        >
          <IconX size={16} />
        </button>
      </div>

      <Tabs defaultValue="setup" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="mx-4 mt-2 grid w-auto grid-cols-2">
          <TabsTrigger value="setup">{t.setup}</TabsTrigger>
          <TabsTrigger value="customize">{t.customize}</TabsTrigger>
        </TabsList>

        <TabsContent
          value="setup"
          className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 pb-6"
        >
          <section className="space-y-2">
            <Label htmlFor="chart-type">{t.chartType}</Label>
            <Select
              value={chart.type}
              onValueChange={(value) => {
                onUpdateChart(chart.id, { type: value as ChartType });
              }}
            >
              <SelectTrigger id="chart-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {getAllChartEntries().map((chartEntry) => {
                  const Icon = chartEntry.icon;
                  return (
                    <SelectItem key={chartEntry.type} value={chartEntry.type}>
                      <span className="flex items-center gap-2">
                        <Icon size={14} />
                        {messages.types[chartEntry.type]}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </section>

          <section className="space-y-2">
            <Label htmlFor="chart-range">{t.dataRange}</Label>
            <div className="flex items-center gap-2">
              <Input
                id="chart-range"
                value={rangeInput}
                onChange={(event) => setRangeInput(event.target.value)}
                onKeyDown={handleRangeKeyDown}
                placeholder="A1:D20"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => applyRange(rangeInput)}
              >
                {t.apply}
              </Button>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="px-0"
              onClick={handleUseSelectionRange}
            >
              {t.useSelection}
            </Button>
          </section>

          <section className="space-y-2">
            <Label htmlFor="chart-x-axis">
              {entry.category === "radial" ? t.labelColumn : t.xAxis}
            </Label>
            {columnSelection.columns.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t.noRange}
              </p>
            ) : (
              <Select
                value={xAxisColumn ?? NO_X_AXIS_OPTION}
                onValueChange={handleXAxisChange}
              >
                <SelectTrigger id="chart-x-axis" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_X_AXIS_OPTION}>{t.none}</SelectItem>
                  {columnSelection.columns.map((column) => (
                    <SelectItem key={column.column} value={column.column}>
                      {column.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </section>

          <section className="space-y-2">
            <Label>
              {entry.category === "radial" ? t.valueColumn : t.series}
            </Label>
            {seriesCandidates.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                {t.noSeries}
              </p>
            ) : (
              <div className="space-y-2">
                {seriesCandidates.map((column) => (
                  <label
                    key={column.column}
                    className="flex cursor-pointer items-center justify-between rounded-sm border px-2 py-1.5 hover:bg-muted/40"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{column.label}</p>
                      <p className="text-xs text-muted-foreground">{column.column}</p>
                    </div>
                    <Checkbox
                      checked={selectedSeries.has(column.column)}
                      onCheckedChange={(checked) =>
                        handleSeriesToggle(column.column, checked === true)
                      }
                    />
                  </label>
                ))}
              </div>
            )}
          </section>
        </TabsContent>

        <TabsContent
          value="customize"
          className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 pb-6"
        >
          <section className="space-y-2">
            <Label htmlFor="chart-title">{t.chartTitle}</Label>
            <Input
              id="chart-title"
              value={chart.title || ""}
              onChange={(e) => onUpdateChart(chart.id, { title: e.target.value })}
              placeholder={messages.untitled}
            />
          </section>

          {capabilities.legendPosition && (
            <section className="space-y-2">
              <Label htmlFor="chart-legend">{t.legend}</Label>
              <Select
                value={chart.legendPosition ?? (entry.category === "radial" ? "right" : "bottom")}
                onValueChange={(value) =>
                  onUpdateChart(chart.id, {
                    legendPosition: value as SheetChart["legendPosition"],
                  })
                }
              >
                <SelectTrigger id="chart-legend" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(["top", "bottom", "right", "left", "none"] as const).map(
                    (position) => (
                      <SelectItem key={position} value={position}>
                        {t.legendPositions[position]}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
            </section>
          )}

          {capabilities.gridlines && (
            <section className="space-y-2">
              <Label>{t.gridlines}</Label>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="chart-gridlines"
                  checked={chart.showGridlines ?? true}
                  onCheckedChange={(checked) =>
                    onUpdateChart(chart.id, { showGridlines: checked === true })
                  }
                />
                <Label htmlFor="chart-gridlines" className="text-sm font-normal">
                  {t.showGridlines}
                </Label>
              </div>
            </section>
          )}

          <section className="space-y-2">
            <Label>{t.colorPalette}</Label>
            <Select
              value={chart.colorPalette ?? "default"}
              onValueChange={(value) =>
                onUpdateChart(chart.id, { colorPalette: value })
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["default", "warm", "cool"] as const).map((palette) => (
                  <SelectItem key={palette} value={palette}>
                    {t.palettes[palette]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </section>
        </TabsContent>
      </Tabs>
    </aside>
  );
}
