---
title: slides-charts
target-version: 0.7.3
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Slides Charts

## Summary

A native `ChartElement` in `@wafflebase/slides` carries charts through PPTX
import, the canvas (editor, thumbnails, PDF), the server preview and PPTX
export. PPTX stores the numbers PowerPoint last computed in the chart part's
caches (`c:numCache`, `c:strCache`), so a chart can be drawn as PowerPoint
showed it without evaluating a formula.

### Goals

- Draw the chart kinds business decks use the way PowerPoint does: bars and
  columns, lines, areas, pies, doughnuts, scatter, bubble and radar, and
  combinations of them on a primary and a secondary axis group.
- Keep what the file says about their look: colors per series and per point,
  data labels, titles, axis scale, number formats, legend, gridlines, text.
- Write charts back to PPTX as real, editable charts.
- Never drop a chart silently: what is not drawn, or drawn simpler than it is,
  is counted in the import report.

### Non-Goals

- **Creating or editing charts inside Wafflebase.** Charts come from an import,
  the content API or a template.
- **Per-series concurrent editing.** A chart is a payload that changes as one.
- **Stock and surface charts, and the 2014 `chartex` kinds** (waterfall,
  treemap, …). The file's own picture of them is shown when it has one.
- **Depth.** 3-D charts are drawn flat.
- **Reusing the sheets renderers.** They are React + Recharts (SVG) and cannot
  paint into the slides canvas or run on the server.

## Proposal Details

### Data model

`ChartElement.data` has two layers.

| Field | Holds | Read by |
|---|---|---|
| `kind`, `grouping`, `title`, `categories`, `series[]` (`name`, `values`, `color`), `legend`, `showGridlines` | the data, and the look in a few words | every client |
| `format` | everything else, as one JSON string (`ChartFormat` in `src/model/chart.ts`) | clients since `format` exists, the server preview, the exporter |

`format` is one string because a Yorkie document is limited by its node count,
a chart has hundreds of formatting values, and nothing edits them one by one.
It refers to series by index (`plots[].series[].index`) and holds no copy of
the values or names. Its parts:

- `plots[]`: type, axis group, grouping, gap width, overlap, hole size, and per
  series and point the paint, marker, labels, x values and bubble sizes.
- `axes[]`: at most two groups of a category (or x) and a value axis.
- `text`, `title`, `legend`, `area`, `plotArea`, `blanks`.

A paint that is absent is automatic; `null` is none. Text sizes are points and
follow the deck's `pxPerPt` like all other text.

**A chart without `format` is drawn as before `format` existed**, except that
`kind: 'bar'` now lies down as the file had it: it used to be drawn upright. That
covers charts imported earlier and those from the content API and templates.
**An older client** ignores `format` and draws the first layer: a combination
as columns, a doughnut as a pie, a scatter, bubble or radar chart as lines. It
does not draw a legend for a chart that has none, as the importer writes
`legend: 'none'`.

`format` and `data` can come from a peer or `PUT .../content`, so readers go
through `readChartFormat` and `readChartData`. They check every field, clamp
numbers to the ranges of the schema types, and bound series (255), points
(32,000 per series and 60,000 per chart), text and the string itself. A series
is drawn once, however often `format` names it. The content API rejects a
`format` that is not a string.

### PPTX import

`src/import/pptx/chart.ts` reads the chart part. A malformed or missing part, or
a chart with *any* plot we do not draw, is unsupported as a whole: half of a
combination would be a wrong chart. It then becomes the picture in the enclosing
`mc:Fallback`, or a gray box, and bumps `unsupportedCharts`.

- Axes are matched to plots by `c:axId`. The axes of the first plot are the
  primary group.
- Categories are formatted on import with the axis' or cache's number format, so
  every client shows dates rather than serial numbers. A date axis also keeps
  the serial numbers, which place the points.
- Fields of typed labels (`[VALUE]`, `[CATEGORY NAME]`, `[CELL RANGE]`, …) are
  resolved on import.
- A `c:pt` index is bounded before it sizes an array.

`chartsSimplified` counts charts drawn without some detail: depth, `ofPie` as a
plain pie, trend lines, error bars, drop and high-low lines, up/down bars, data
tables, minor gridlines, display unit captions, outer category levels, picture
fills and markers, and shapes drawn over the chart.

### Layout and painting

`layoutChart` (`src/view/canvas/chart-layout.ts`) turns a chart into a list of
paths and texts. It touches no DOM and measures text through a callback. The
canvas (`drawChart`) and the server preview (`mcp/preview/scene.ts`) both paint
that list, so there is one layout. The preview draws at most 20,000 marks per
scene and shows a placeholder for the charts past that.

Automatic axis limits follow Microsoft KB 214075. What no document specifies is
a named constant in `chart-layout.ts`: the room around titles, legend and
labels, when category labels wrap or slant, the size of legend keys, and where
"best fit" pie labels go. Expect differences of a few pixels from PowerPoint
there; a chart whose file states a manual layout does not depend on them.

### PPTX export

`src/export/pptx/chart.ts` writes `ppt/charts/chartN.xml` with cached values, in
schema order (PowerPoint refuses a part that is not), and an embedded workbook
with the same data in one sheet, which is what "Edit Data" opens. An import of
the result gives an equal chart. A chart without `format` is written with what
is known, and PowerPoint picks its own defaults for the rest. Chart text is
scaled like all text in a deck authored here (see
[slides-pptx-export.md](slides-pptx-export.md)).

### Fonts

`collectFontFamilies` and `collectFontUsage` include chart text (`chartTexts`),
so deck fonts load for charts and are kept on export.

### Testing

- `test/model/chart-*.test.ts`: number formats, and hostile `format` values.
- `test/view/canvas/chart-layout.test.ts`: geometry per kind, axes, labels,
  legend, and the bound on the worst stored chart.
- `test/import/pptx/chart*.test.ts`, `test/export/pptx/chart.test.ts`: each
  property read, and import → export → import equality.
- `packages/backend/src/mcp/preview/render-preview.spec.ts`: the preview.

### Risks and Mitigation

- **Fidelity of automatic layout.** See above. Files state colors, scales, sizes
  and often layouts, and those are followed.
- **Absent elements.** Office 2007 and the schema disagree on some defaults
  (`c:varyColors`, `c:smooth`, `c:delete`). We assume not varied except for
  pies, not smooth and not deleted. PowerPoint writes all three itself, so this
  matters for files from other programs.
- **Size.** A chart of 32,000 points is within Excel's limit but large for a
  Yorkie document. `format` adds x values, sizes and dates only.
