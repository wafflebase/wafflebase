# Sheets chart editing

The chart engine paints almost everything PowerPoint can say about a chart, but
the editor offers a title, a legend position, gridlines, data labels and three
palettes. Close that gap in one PR: fix the data-binding defects, expose the
engine's options, edit on the chart itself, and give agents and imports the
same options.

Out of scope: new chart types (radar, waterfall; a new `type` crashes older
clients), combining several ranges, aggregation, chart templates, a slides
chart editor.

## Contract (everyone builds on it)

- `packages/sheets/src/model/workbook/chart-options.ts`: option types, the rule
  table, `parseChartOptions`, `applyChartPatch` (`null` resets, objects merge),
  `ChartPatch`, `chartPointKey`, `pinSeriesColors`, `CHART_STYLE_FIELDS`.
- `ChartEnv.onRegion` / `ChartRegion` in slides `chart-layout.ts`.
- Dataset (frontend `chart-utils.ts`), used by the scene:
  - `ChartSeries.source`: the key of the series in `seriesStyles` (column
    letter, or row number with `seriesInRows`); `ChartDataset.categories` stays
    `rows[i][xKey]`.
  - `PieDatasetEntry.pointKey`, and point keys are `chartPointKey(category)`.
  - `PieDataset.source`: series key of the value column.

## Work

- [x] Data: label column deletion, source range deletion, tab deletion, stable
      colors, header toggle, series in rows, hidden rows
- [x] Engine: `onRegion`, rotated value-axis labels
- [x] Scene: map every option to the engine
- [x] Panel: sections, series scope, axes, reset to automatic, source tab
- [x] On the chart: select parts, double-click, inline title, duplicate, copy
      style
- [x] REST PATCH/DELETE, MCP list/update/delete, CLI schema
- [x] XLSX chart import
- [x] Design doc, user docs, visual baselines
- [x] Verified in the running app

## Review

Known limits, left out on purpose:

- A legend with more entries than fit drops the rest without a "+N more". The
  engine is shared with slides and follows PowerPoint there.
- Replacing one hidden series by deleting its column can still shift colors;
  REST and MCP writes do not pin colors.
- Two categories of the same name share one highlight.
- XLSX import skips radar and stacked line charts, multi-level categories,
  multi-ring doughnuts and grouped charts, and reports how many it skipped.
