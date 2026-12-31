---
title: charts
target-version: 0.7.4
---

# Charts

## Summary

Floating charts over a sheet: bar, line, area, pie and scatter, with variants
(stacked, horizontal, combo, donut) as options of a type. The slides chart
engine paints them. What it can draw is edited in a Setup/Customize panel and
on the chart itself, and set through REST, MCP, the CLI and XLSX import.

## Goals / Non-Goals

### Goals

- Draw with the same engine as slides ([slides-charts.md](../slides/slides-charts.md)),
  so that a feature is built once and charts look alike in both
- Refactor chart rendering into a registry pattern for easy future extension
- Restructure the chart editor panel into Setup / Customize tabs
- Let every look the engine draws for these types be edited, without a wall of
  fields: the part that is clicked is the part that is edited
- One definition of the options for the editor, REST, MCP and imports
- Maintain backward compatibility with existing chart data in Yorkie documents

### Non-Goals

- Multiple data range combination, aggregation of repeated categories
- Specialized chart types: histogram, candlestick, waterfall, treemap,
  organizational, geo, radar, gauge, scorecard, timeline, table
- Chart templates, free placement of titles and legends
- SPARKLINE formula function (separate track)

## Proposal Details

### 1. Type System

`ChartType` is defined in `packages/sheets/src/model/workbook/worksheet-document.ts`
(re-exported from `packages/frontend/src/types/worksheet.ts`):

```typescript
export type ChartType = "bar" | "line" | "area" | "pie" | "scatter";
```

`"bar"` renders upright bars (Google Sheets' "Column chart") unless
`horizontal` is set.

The list does not grow for variants. A client that does not know a type throws
in `getChartEntry`, which an open tab of an older version would do, while one
that does not know a field draws the base type. Such a client still does not
shift `lineColumns` and `rightAxisColumns` when it inserts or deletes a column,
and an old backend drops the fields from a `PUT`; deploy the backend first.

### 2. SheetChart Data Model

The existing `SheetChart` structure is reused with semantic reinterpretation
per chart type. No Yorkie schema migration required.

```typescript
export type SheetChart = {
  id: string;
  type: ChartType;
  title?: string;
  sourceTabId: string;
  sourceRange: string;       // A1 notation (e.g. "A1:C20")
  xAxisColumn?: string;      // column letter (e.g. "A"); "" = none, unset = detect
  seriesColumns?: string[];  // column letters (e.g. ["B", "C"])
  anchor: Sref;
  offsetX: number;           // logical px from anchor cell
  offsetY: number;
  width: number;             // logical px
  height: number;
  // Phase 1 customization (all optional, defaults applied at render)
  legendPosition?: "top" | "bottom" | "right" | "left" | "none";
  showGridlines?: boolean;   // default: true for cartesian, N/A for pie
  colorPalette?: string;     // preset name: "default" | "warm" | "cool" etc.
  // Variants
  stacking?: "none" | "stacked" | "percent"; // bar, area
  horizontal?: boolean;                      // bar
  donut?: boolean;                           // pie
  lineColumns?: string[];                    // bar, upright: drawn as lines
  rightAxisColumns?: string[];               // series drawn as lines
  showDataLabels?: boolean;
};
```

A field that does not apply to the type is kept but ignored
(`chartVariants`), so switching the type and back loses nothing. Columns that
are not plotted are ignored too. `lineColumns` and `rightAxisColumns` follow
inserted, deleted and moved columns as `seriesColumns` does
(`CHART_COLUMN_LISTS` in `worksheet-structure.ts`).

#### Options

`SheetChart` also has the fields of `ChartOptions`
(`packages/sheets/src/model/workbook/chart-options.ts`): axes, text, data
labels, `seriesStyles`, header row, series in rows and so on. `CHART_OPTION_RULES`
there says which values are valid; the panel takes its limits from it, REST and
MCP validate with `parseChartOptions`, the canvas reads with `readChartOptions`
(what the parser refuses counts as absent), and the XLSX importer's output has to
pass it. An option is therefore added in one place, then mapped in
`chart-scene.ts` and given a control. Which options apply to which
chart is in `chart-variants.ts` beside it, for the panel, the canvas and MCP.

- **Absent means automatic.** Nothing stores a default. `applyChartPatch`
  writes a change: `null` removes a field, objects merge, and only what differs
  is written.
- **Fields, not a JSON string.** Slides keep the look of a chart in one string,
  which nothing edits. Here two people edit one chart, so each option is a node
  and concurrent changes of different options both win. Creating the same
  nested object at once (both set the first option of an axis) keeps one of
  them.
- **`seriesStyles` is keyed by the source**, a column letter or, with
  `seriesInRows`, a row number. Keys follow inserted, deleted and moved cells
  (`chart-source.ts`).
- **`points` are keyed by category** (`chartPointKey`), not by index, so a
  highlight survives sorting. Rows with the same category share it. Office and
  Google Sheets key by index, and users report colors that jump.
- **Automatic colors** go by the place among the plotted series, which shifts
  when one is removed. The editor therefore writes `colorIndex` down when it
  changes the list (`pinSeriesColors`).
- **`#REF!`** as `sourceRange` says that all charted cells were deleted.

#### Field Semantics by Chart Type

| Field            | bar / line / area          | pie                    | scatter                |
| ---------------- | -------------------------- | ---------------------- | ---------------------- |
| `xAxisColumn`    | Category axis column       | Label column           | X-value column (num)   |
| `seriesColumns`  | Value columns (multi)      | Value column (single)  | Y-value columns (num)  |

#### Pie Dataset

Pie charts need a flat `{ name, value, color }[]` structure. A dedicated
builder function converts the standard SheetChart fields:

```typescript
type PieDatasetEntry = { name: string; value: number; color: string };
type PieDataset = { entries: PieDatasetEntry[] };

function buildPieDataset(root, chart, palette?: string): PieDataset;
```

- Rows with non-positive values are excluded.
- The label column provides slice names; the first series column provides
  values.

#### Scatter Dataset

Scatter reuses the existing `ChartDataset` structure. Both X and Y values
are numeric. The `xKey` field references numeric X values instead of
categorical labels.

#### Label Formatting

Category / x-axis labels, pie slice names, and series header labels are
produced with `getCellDisplayValue` in `chart-utils.ts`, which resolves the
cell's effective number/date format (sheet → col → row → range → cell via
`resolveWorksheetCellStyle`) and applies `formatValue`. This makes a date
column with a Locale Date format show the formatted date rather than the raw
value, matching the on-sheet appearance.

Numeric **series values** instead use `getCellRawValue` (raw `cell.v`): they
are parsed by `toNumeric`, so a formatted string like `"$300.00"` or `"1,234"`
must not reach the parser. Labels are formatted; values stay raw. The engine
draws category names as they are, so they are formatted in this extraction
layer.

### 3. Chart Registry

A central registry maps each `ChartType` to its editor metadata and icon.

File: `packages/frontend/src/app/spreadsheet/charts/chart-registry.ts`

```typescript
type ChartCategory = "cartesian" | "radial" | "scatter";

type EditorCapabilities = {
  xAxis: boolean;          // show X-axis column selector
  series: boolean;         // show series checkboxes
  multiSeries: boolean;    // allow multiple series selection
  axes: boolean;           // show the Axes section
  legendPosition: boolean; // show legend position in Customize
  stacking: boolean;       // show the stacking picker
  horizontal: boolean;     // show "Horizontal bars"
  donut: boolean;          // show "Donut"
};

type ChartRegistryEntry = {
  type: ChartType;
  icon: ComponentType<{ size: number }>;
  category: ChartCategory;
  editorCapabilities: EditorCapabilities;
};
```

Registry entries:

| Type    | Category   | multiSeries | axes      | stacking | horizontal | donut |
| ------- | ---------- | ----------- | --------- | -------- | ---------- | ----- |
| bar     | cartesian  | yes         | yes       | yes      | yes        | no    |
| line    | cartesian  | yes         | yes       | no       | no         | no    |
| area    | cartesian  | yes         | yes       | yes      | no         | no    |
| pie     | radial     | no          | no        | no       | no         | yes   |
| scatter | scatter    | yes         | yes       | no       | no         | no    |

All types have the x-axis (label column) and series controls and a legend.

### 4. Rendering

```
SheetChart + cells
  → buildChartScene       plain JSON: dataset, options that apply (chart-scene.ts)
  → chartSceneToElement   the engine's `data` and `ChartFormat`
  → paintChart            @wafflebase/slides, onto a canvas (chart-canvas.tsx)
```

- **Repaint** is keyed on the JSON of the scene, the size of the frame, and the
  attributes of `<html>` that carry the theme. Text stays 12px at every zoom.
- **Colors** must be `#rrggbb` for the engine. `readColors` paints each CSS
  color (variables, `oklch()`, translucent borders) on one pixel over the
  background and reads it back.
- **Numbers.** Ticks and labels take the format of their column. The engine only
  knows Excel codes, so the scene names codes such as `series:2` and the
  `ChartEnv.number` hook formats them with the sheets formatter.
- **Tooltip.** `ChartEnv.onPoint` reports where each value was drawn;
  `findHover` picks the slice, the nearest dot, or every series of the nearest
  category.
- **Data labels** are left out where they would cover an earlier one
  (`ChartEnv.sparseLabels`); slides keep all of them, as Office does.

Rules that differ from PowerPoint's defaults:

- Value axes start at zero unless values lie on both sides of it.
- Horizontal bars list the first category at the top.
- Over 100% stacked bars, lines always use the right axis, since the left one
  counts shares. When every series is on the right axis, the left one is used.
- An area is two plots, a translucent fill and a line for its upper edge. An
  empty cell is zero in the fill and a gap in the line.
- Lines are straight, where Recharts smoothed them. A value with none beside it
  gets a dot, since no line leads to it.
- Scatter charts take x from the raw cell (`ChartDataset.xValues`). When no x is
  a number, dots stand at 1, 2, 3 …, as in Excel.

### 5. Editing

#### Panel

`chart-editor-panel.tsx`, with its parts in `chart-editor/`. **Setup** binds the
data (type and variants, source sheet and range, rows/columns, headers, x-axis,
series and their order, hidden and empty cells). **Customize** has one section
per part: Chart, Title, Series, Axes, Legend, Data labels. Series and Axes edit
one of several, chosen under "Apply to".

- Only controls with an effect are shown (`chart-controls.ts`): no trendline on
  stacked bars, no limits on an axis of names.
- An unset value reads "Auto" and a set one has a reset button.
- Values are written on blur or Enter, so typing makes one undo step and a
  peer's edit does not fight the caret.

#### On the chart

`ChartTarget` (`charts/chart-target.ts`) is the selected part. The canvas and the
panel share it: a click sets it and the panel follows; a scope chosen in the
panel is outlined on the chart.

- The first click selects the chart, the next one a part of it, and a click on a
  selected series one point. Escape steps back out. A drag always moves the chart.
- **Keyboard**: `Mod+Alt+5` selects a chart and then the next one, Enter opens
  the editor on it with the focus inside, Escape closes it and gives the focus
  back to the grid. Keys pressed in a panel, menu or list never reach the
  selected object (`isObjectKeyEvent`).
- **Phone**: the editor is the lower half of the sheet, so the chart stays in
  view.
- The engine reports boxes through `ChartEnv.onRegion` and values through
  `onPoint`; `charts/chart-selection.ts` finds the part at a position, without DOM.
- Delete acts on the selected part and never on the whole chart while a part is
  selected.
- Title and subtitle are DOM in the frame, not painted, so the title is edited in
  place.

#### Other surfaces

REST has `PATCH` and `DELETE` per chart besides the collection routes
([rest-api.md](../rest-api.md)); MCP lists, adds, updates and deletes charts
([remote-mcp.md](../remote-mcp.md)). XLSX import creates charts; see
[file-import.md](file-import.md). XLSX export writes them as native Excel charts;
see [xlsx-export.md](xlsx-export.md). A new option also needs a mapping in
`xlsx-chart.ts`.

### 6. Color Palettes

Phase 1 provides 3 built-in palettes:

```typescript
const COLOR_PALETTES = {
  default: [
    "var(--chart-1)",
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-4)",
    "var(--chart-5)",
  ],
  warm: ["#e76f51", "#f4a261", "#e9c46a", "#d4a373", "#c97c5d"],
  cool: ["#264653", "#2a9d8f", "#457b9d", "#6a8caf", "#84a9c4"],
};
```

The `default` palette is the design system's categorical series
(`chart-1`…`chart-5` in DESIGN.md: syrup, denim, teal, rose, olive gold,
each with a lifted dark-mode stop). It used to be five `color-mix` tints of
the one syrup accent, which rendered as orange / brick / salmon and could
not be told apart in a legend. Past its five colors a palette goes on in
lighter and darker rounds of the same five (`getSeriesColor`), so the sixth
series differs from the first instead of repeating it. Named palettes use fixed colors that work
across light and dark themes.

### 6a. Source Layout Detection and Placement

`detectChartSourceLayout(sheet, range)` guesses, as Google Sheets does, how
the source range is laid out. It runs at render time, so the editor and the
chart always agree, and nothing new is stored:

- **Header row** — the first row is a header when some column has
  non-numeric text there over numeric data below. A numbers-only range
  (`B2:D4`) has no header, so its first row is charted rather than becoming
  series named "1200" / "1250". With no numbers below row 1 at all the old
  header assumption stays.
- **Label column** — the first column labels categories when its data holds
  text, or when there is a header row (a "Year" column of 2024, 2025).
  Numbers-only data without a header has none: every column is a series and
  categories are row positions 1, 2, 3.

`xAxisColumn` therefore has three states: a column letter (explicit),
`NO_X_AXIS_COLUMN` (`""`, explicit "None" — the X-axis picker's first
option), and unset (follow detection). A headerless column is named
`Column C` in the legend and pickers; a data value is never shown as a
header.

On insert, `getDefaultChartTitle` names the chart after its series headers
("Revenue", "Revenue and Cost by Month"; `Chart` without headers), and
`computeNewChartPlacement` anchors it **beside** the source range — to the
right, else below, kept inside the visible scrollable area when it fits,
and to the right off screen otherwise — never on top of the data. A
currency or percent source column makes the value axis tick in that format
(`ChartDataset.valueFormats`, per series; an axis takes the format of its first
series); scatter keeps the plain formatter since one
formatter serves both of its numeric axes.

Detection is not persisted, so editing the source so that the first row becomes
all numbers flips it to data. `headerRow` overrides it.

### 7. Data Flow

```
User inserts chart
  → handleInsertChart() creates SheetChart with defaults
  → Yorkie doc.update() persists chart
  → ChartObjectLayer reads charts from root.sheets[tabId].charts
  → For each chart:
      1. buildChartScene() resolves cells and options (fallback to defaults)
      2. ChartCanvas paints the scene
  → Chart editor panel reads registry for Setup/Customize UI
```

### 8. Backward Compatibility

All new `SheetChart` fields are optional with render-time defaults:
- `legendPosition` defaults to `"bottom"` for cartesian, `"right"` for pie
- `showGridlines` defaults to `true`
- `colorPalette` defaults to `"default"`
- `stacking` defaults to `"none"`; the other variants and data labels are off

Existing charts with `type: "bar" | "line"` continue to work unchanged.

### 9. Lazy Loading

The current lazy-loading strategy is preserved:
- `ChartObjectLayer` and `ChartEditorPanel` are loaded via `React.lazy`
- The chart engine is loaded with them, from a chunk apart from the slides
  editor (`slides-chart-engine` in `vite.config.ts`): 73 kB gzip for the first
  chart of a sheet. An import from `themes/` or `view/editor/` of slides would
  add the editor's 290 kB

### 10. Testing Strategy

- **Unit tests** for chart-utils: `buildPieDataset()`, scatter dataset
  building with numeric X values
- **Unit tests** for chart-registry: all types registered, lookup
  returns correct entry
- **Scene and hover tests**
  (`packages/frontend/tests/app/spreadsheet/charts/chart-scene.test.ts`): options that apply, axes,
  and what the pointer hits, through the real engine
- **Visual regression tests**: snapshot each chart type and variant
- **Editor interaction tests**: tab switching, type change updates UI,
  pie enforces single series selection

## Risks and Mitigation

| Risk | Impact | Mitigation |
| ---- | ------ | ---------- |
| Scatter with non-numeric X values produces empty chart | Low | Validate at dataset build time, show "Not enough numeric data" fallback |
| Adding optional fields to Yorkie doc may cause issues with old clients | Low | All fields optional with render-time defaults; old clients ignore unknown fields |

## Phase Roadmap

### Phase 1 (this document)
- 5 chart types: bar, line, area, pie, scatter
- Registry pattern architecture
- Setup/Customize editor tabs
- Basic customization: title, legend, gridlines, color palette

### Phase 2, first part (done)
- The slides chart engine in place of Recharts
- Stacked / 100% stacked bars and areas, horizontal bars, combo with a right
  axis, donut, data labels

### Phase 3 (done)
- All options of `ChartOptions`, editing on the chart, style copy, duplicate
- REST, MCP and CLI editing; XLSX chart import

### Later
- Multiple data range combination, aggregation
- Histogram, candlestick, waterfall, radar, treemap, organizational, gauge,
  scorecard. A new `type` throws in clients that do not know it, so these need a
  fallback first
- Geo chart (requires map library)
- Annotated timeline, table chart
- SPARKLINE formula function
