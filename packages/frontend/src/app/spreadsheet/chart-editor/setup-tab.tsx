import { useState } from "react";
import { toast } from "sonner";
import { IconArrowDown, IconArrowUp } from "@tabler/icons-react";
import { pinSeriesColors, type ChartPatch } from "@wafflebase/sheets";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import type { SheetChart, SpreadsheetDocument } from "@/types/worksheet";
import {
  NO_X_AXIS_COLUMN,
  chartPlottedSeries,
  detectChartSourceLayout,
  formatA1Range,
  getDefaultChartColumns,
  parseA1Range,
  resolveChartColumns,
} from "../chart-utils";
import { chartMessages } from "../chart.messages";
import { getAllChartEntries, getChartEntry } from "../charts/chart-registry";
import { chartVariants } from "../charts/chart-scene";
import { chartControls } from "./chart-controls";
import { CheckField, Hint, SelectField, TextField } from "./fields";

/** Option for "no X-axis column" (Radix forbids an empty item value). */
const NO_X_AXIS_OPTION = "__none__";

/** Each is a series with a row of its own here. */
const MAX_COLUMNS = 200;

/** What the chart is and which cells it draws. */
export function SetupTab({
  root,
  chart,
  currentTabId,
  getSelectionRange,
  onUpdate,
}: {
  root: SpreadsheetDocument;
  chart: SheetChart;
  /** The tab that `getSelectionRange` is about. */
  currentTabId: string;
  getSelectionRange: () => string | null;
  onUpdate: (patch: ChartPatch) => void;
}) {
  const messages = chartMessages();
  const t = messages.editor;
  const [announcement, setAnnouncement] = useState("");

  const entry = getChartEntry(chart.type);
  const capabilities = entry.editorCapabilities;
  const variants = chartVariants(chart);
  const inRows = chart.seriesInRows === true;
  const sourceSheet = root.sheets[chart.sourceTabId];
  const isSourceMissing = !root.tabs[chart.sourceTabId] || !sourceSheet;
  const parsedRange = parseA1Range(chart.sourceRange);

  const { columns, xAxisColumn, seriesColumns } = resolveChartColumns(root, chart);
  const labelOf = new Map(columns.map(({ column, label }) => [column, label]));
  const order = columns.map(({ column }) => column);
  const candidates = order.filter((column) => column !== xAxisColumn);
  const isInColumnOrder = seriesColumns.every(
    (column, i) =>
      i === 0 || order.indexOf(seriesColumns[i - 1]) < order.indexOf(column),
  );
  // As they are drawn, once that is an order of its own.
  const listed = isInColumnOrder
    ? candidates
    : [
        ...seriesColumns,
        ...candidates.filter((column) => !seriesColumns.includes(column)),
      ];
  // A pie draws one series; of rows, the columns are its slices.
  const isSingle = !capabilities.multiSeries && !inRows;

  const plotted = chartPlottedSeries(root, chart).map(({ source }) => source);
  const { blanks } = chartControls(chart, plotted);

  /** The columns to draw, and what keeps the colors of those that stay. */
  const seriesPatch = (next: string[]): ChartPatch => {
    const changed =
      next.length !== seriesColumns.length ||
      next.some((column, i) => column !== seriesColumns[i]);
    if (!changed || inRows || isSingle) return { seriesColumns: next };
    return {
      seriesColumns: next,
      seriesStyles: pinSeriesColors(chart, seriesColumns, next),
    };
  };

  const rangeProblem = (text: string): string | undefined => {
    const parsed = parseA1Range(text);
    if (!parsed) return t.invalidRange;
    const [from, to] = parsed;
    if (to.r === from.r || to.c === from.c) return t.rangeTooSmall;
    return to.c - from.c >= MAX_COLUMNS ? t.rangeTooWide(MAX_COLUMNS) : undefined;
  };

  const applySource = (tabId: string, text: string) => {
    const parsed = parseA1Range(text);
    const range = parsed ? formatA1Range(parsed) : text;
    if (range === chart.sourceRange && tabId === chart.sourceTabId) return;
    // More or fewer rows of the same columns are the same series.
    const isSameSeries =
      tabId === chart.sourceTabId &&
      !inRows &&
      parsed?.[0].c === parsedRange?.[0].c &&
      parsed?.[1].c === parsedRange?.[1].c;
    if (parsed && isSameSeries) {
      onUpdate({ sourceRange: range });
      return;
    }
    const defaults =
      parsed &&
      getDefaultChartColumns(
        parsed,
        detectChartSourceLayout(root.sheets[tabId], parsed),
      );
    onUpdate({
      ...(tabId !== chart.sourceTabId && { sourceTabId: tabId }),
      sourceRange: range,
      xAxisColumn: defaults?.xAxisColumn ?? null,
      seriesColumns: defaults?.seriesColumns ?? null,
      // The letters stand for other data now.
      seriesStyles: null,
      headerRow: null,
      lineColumns: null,
      rightAxisColumns: null,
    });
  };

  const useSelection = () => {
    const selection = getSelectionRange();
    const problem = selection ? rangeProblem(selection) : t.selectRangeFirst;
    if (!selection || problem) {
      toast.error(problem);
      return;
    }
    applySource(currentTabId, selection);
  };

  const changeXAxis = (option: string) => {
    const nextXAxis = option === NO_X_AXIS_OPTION ? NO_X_AXIS_COLUMN : option;
    const available = order.filter((column) => column !== nextXAxis);
    const kept = seriesColumns.filter((column) => available.includes(column));
    onUpdate({
      xAxisColumn: nextXAxis,
      ...seriesPatch(kept.length > 0 ? kept : available.slice(0, 1)),
    });
  };

  const toggleSeries = (column: string, enabled: boolean) => {
    if (isSingle) {
      onUpdate({ seriesColumns: [column] });
      return;
    }
    const others = seriesColumns.filter((other) => other !== column);
    const next = [...others];
    if (enabled) {
      const after = isInColumnOrder
        ? others.findIndex((other) => order.indexOf(other) > order.indexOf(column))
        : -1;
      next.splice(after < 0 ? others.length : after, 0, column);
    }
    onUpdate(seriesPatch(next));
  };

  const moveSeries = (column: string, by: -1 | 1) => {
    const at = seriesColumns.indexOf(column);
    const to = at + by;
    if (to < 0 || to >= seriesColumns.length) return;
    const next = seriesColumns.filter((other) => other !== column);
    next.splice(to, 0, column);
    onUpdate(seriesPatch(next));
    setAnnouncement(t.movedTo(labelOf.get(column) ?? column, to + 1, next.length));
  };

  const detectedHeader =
    parsedRange && sourceSheet
      ? detectChartSourceLayout(sourceSheet, parsedRange).headerRow
      : true;
  const isRadial = entry.category === "radial";

  return (
    <div className="space-y-4">
      <SelectField
        stacked
        label={t.chartType}
        value={chart.type}
        options={getAllChartEntries().map(({ type, icon: Icon }) => ({
          value: type,
          label: (
            <span className="flex items-center gap-2">
              <Icon size={14} />
              {messages.types[type]}
            </span>
          ),
        }))}
        onChange={(type) => type && onUpdate({ type })}
      />

      {capabilities.stacking && (
        <SelectField
          stacked
          label={t.stacking}
          value={variants.stacking}
          options={(["none", "stacked", "percent"] as const).map((value) => ({
            value,
            label: t.stackings[value],
          }))}
          onChange={(stacking) => stacking && onUpdate({ stacking })}
        />
      )}
      {capabilities.horizontal && (
        <CheckField
          label={t.horizontal}
          checked={variants.horizontal}
          onChange={(horizontal) => onUpdate({ horizontal })}
        />
      )}
      {capabilities.donut && (
        <CheckField
          label={t.donut}
          checked={variants.donut}
          onChange={(donut) => onUpdate({ donut })}
        />
      )}

      <div className="space-y-4 border-t pt-4">
        {isSourceMissing && (
          <p role="alert" className="text-sm text-destructive">
            {t.sourceMissing}
          </p>
        )}
        <SelectField
          stacked
          label={t.sourceTab}
          placeholder={t.chooseTab}
          value={isSourceMissing ? undefined : chart.sourceTabId}
          options={Array.from(root.tabOrder)
            .filter((id) => root.tabs[id]?.type === "sheet")
            .map((id) => ({ value: id, label: root.tabs[id].name }))}
          onChange={(id) => id && applySource(id, chart.sourceRange)}
        />
        <TextField
          label={t.dataRange}
          value={chart.sourceRange}
          placeholder="A1:D20"
          check={rangeProblem}
          onChange={(text) => text && applySource(chart.sourceTabId, text)}
        />
        <Button type="button" variant="outline" size="sm" onClick={useSelection}>
          {t.useSelection}
        </Button>
      </div>

      <div className="space-y-1">
        <CheckField
          label={t.headerRow}
          checked={chart.headerRow ?? detectedHeader}
          onReset={
            chart.headerRow === undefined
              ? undefined
              : () => onUpdate({ headerRow: null })
          }
          onChange={(headerRow) => onUpdate({ headerRow })}
        />
        <CheckField
          label={t.seriesInRows}
          checked={inRows}
          onChange={(next) => onUpdate({ seriesInRows: next ? true : null })}
        />
      </div>

      {columns.length === 0 ? (
        !isSourceMissing && <Hint>{t.noRange}</Hint>
      ) : (
        <>
          <SelectField
            stacked
            label={
              inRows ? t.seriesNames : isRadial ? t.labelColumn : t.xAxis
            }
            value={xAxisColumn ?? NO_X_AXIS_OPTION}
            options={[
              { value: NO_X_AXIS_OPTION, label: t.none },
              ...columns.map(({ column, label }) => ({ value: column, label })),
            ]}
            onChange={(option) => option && changeXAxis(option)}
          />

          <fieldset className="space-y-2">
            <Label asChild>
              <legend>
                {inRows ? t.categories : isRadial ? t.valueColumn : t.series}
              </legend>
            </Label>
            {listed.length === 0 && <Hint>{t.noSeries}</Hint>}
            <ul className="space-y-2">
              {listed.map((column) => {
                const label = labelOf.get(column) ?? column;
                const at = seriesColumns.indexOf(column);
                return (
                  <li
                    key={column}
                    className="flex items-center rounded-sm border pr-1"
                  >
                    <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 px-2 py-1.5 hover:bg-muted/40">
                      <Checkbox
                        aria-label={label}
                        checked={at >= 0}
                        onCheckedChange={(checked) =>
                          toggleSeries(column, checked === true)
                        }
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">
                          {label}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {column}
                        </span>
                      </span>
                    </label>
                    {at >= 0 && !isSingle && seriesColumns.length > 1 && (
                      <>
                        <MoveButton
                          label={t.moveUp(label)}
                          icon={IconArrowUp}
                          isAtEnd={at === 0}
                          onClick={() => moveSeries(column, -1)}
                        />
                        <MoveButton
                          label={t.moveDown(label)}
                          icon={IconArrowDown}
                          isAtEnd={at === seriesColumns.length - 1}
                          onClick={() => moveSeries(column, 1)}
                        />
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            <p role="status" className="sr-only">
              {announcement}
            </p>
          </fieldset>
        </>
      )}

      <div className="space-y-2 border-t pt-4">
        <CheckField
          label={t.excludeHidden}
          checked={chart.excludeHidden ?? false}
          onChange={(next) => onUpdate({ excludeHidden: next ? true : null })}
        />
        {blanks.length > 0 && (
          <SelectField
            stacked
            label={t.blanks}
            value={blanks.find((kind) => kind === chart.blanks) ?? "gap"}
            options={blanks.map((value) => ({
              value,
              label: t.blankKinds[value],
            }))}
            onChange={(kind) =>
              onUpdate({ blanks: kind === "gap" ? null : kind })
            }
          />
        )}
      </div>
    </div>
  );
}

function MoveButton({
  label,
  icon: Icon,
  isAtEnd,
  onClick,
}: {
  label: string;
  icon: typeof IconArrowUp;
  isAtEnd: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      className="size-7 p-0 text-muted-foreground has-[>svg]:px-0 aria-disabled:cursor-default aria-disabled:opacity-40 pointer-coarse:size-11"
      aria-label={label}
      title={label}
      // Not `disabled`, which would drop the focus of whoever moves it there.
      aria-disabled={isAtEnd}
      onClick={onClick}
    >
      <Icon size={14} />
    </Button>
  );
}
