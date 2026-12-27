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
  combinations of them on a primary and a secondary axis group; stock and
  surface charts; and the 2014 `chartex` kinds: waterfall, funnel, treemap,
  sunburst, box and whisker, histogram and Pareto.
- Draw 3-D charts in the view the file states.
- Keep what the file says about their look: colors per series and per point,
  data labels, titles, axis scale, number formats, legend, gridlines, text,
  trend lines, error bars, data tables and nested categories.
- Write charts back to PPTX as real, editable charts.
- Never drop a chart silently: what is not drawn, or drawn simpler than it is,
  is counted in the import report.

### Non-Goals

- **Creating or editing charts inside Wafflebase.** Charts come from an import,
  the content API or a template.
- **Per-series concurrent editing.** A chart is a payload that changes as one.
- **Region maps.** They need the borders of the regions, which no file has. The
  file's own picture of them is shown when it has one. They are the only charts
  left in `unsupportedCharts` that Office writes.
- **The lighting of 3-D charts.** `sp3d` and `scene3d` of a chart are not read;
  faces are shaded as those of the `cube` preset shape.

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
the values or names. Pictures are beside it, in `pictures[]`, and a fill names
one by index (`paint: { kind: 'picture', at }`): whatever finds, loads, copies
or replaces the images of a deck (`picturesOf`, template copies, the exporters)
only knows objects with a `src`. A fill that names none has its color.

Parts of `format`:

- `plots[]`: type, axis group, grouping, gap width, overlap, hole size, and per
  series and point the paint, marker, labels, x values and bubble sizes.
- `axes[]`: at most two groups of a category (or x) and a value axis, which is
  all a chart can have ([MS-XLS] 2.2.3.5, "one or two axis groups"). The schema
  allows more; plots of a third group go on the second, and are counted.
- `text`, `title`, `legend`, `area`, `plotArea`, `blanks`, `table`, `view3d` and
  the walls (`floor`, `sideWall`, `backWall`).

A stock chart is a line plot with `stock`; a 3-D chart is its flat type with
`solid`; a pie of pie, or bar of pie, is a pie with `second`; a Pareto chart is
a histogram with `pareto`. A 2014 chart is the only
plot of its chart. It keeps the values it was made from (a histogram its raw
numbers, not its classes), as PowerPoint computes the rest too.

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
`format` that is not a string and `pictures` that are not an array.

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
- A `c:pt` or `cx:pt` index is bounded before it sizes an array.
- The pictures of fills and markers are uploaded before the part is read, like
  those of shapes. Their own size is kept where it is needed: for markers, and
  for `c:pictureOptions` that repeat them.
- **Shapes drawn over a chart** (`c:userShapes`) become ordinary shapes in a
  group with the chart, which then moves and scales as one. A round trip keeps
  the group, not the drawing part. A frame inside the drawing is dropped, as it
  could name the chart itself.

`src/import/pptx/chart-ex.ts` reads the `chartExN.xml` parts of the 2014 kinds.
Office stores them almost without a look, so what a file leaves out becomes the
gray text and hairlines of the Office 2013 chart style, stated in `format`.
`pickAlternate` takes the chart of an `mc:AlternateContent`; its fallback is used
only when the chart cannot be drawn.

`chartsSimplified` counts charts drawn without some detail: more than 5,000
points in a chart with depth, a surface with only some of its points
(`reducesDepth`), a third axis group, and a drawing over a chart that cannot be
read. Text in a gradient, pattern or picture has one color (`textApproximated`).

### Layout and painting

`layoutChart` (`src/view/canvas/chart-layout.ts`) turns a chart into a list of
paths and texts. It touches no DOM and measures text through a callback. The
canvas (`drawChart`) and the server preview (`mcp/preview/scene.ts`) both paint
that list, so there is one layout. The preview draws at most 20,000 marks per
scene and shows a placeholder for the charts past that.

Automatic axis limits follow Microsoft KB 214075. What no document specifies is
a named constant in `chart-layout.ts`: when category labels wrap or slant, and
the room below.

**Automatic layout.** A file without `c:layout` leaves the room around the plot
to the application. `OFFICE` in `chart-layout.ts` has what PowerPoint leaves,
measured in its PDFs on charts of two sizes, in three fonts, with text of 10 to
20 pt. Room is in points whatever the size of the chart, plus a share of the
text next to it. A value axis has at most ten steps, no closer than 1.25 em
(3.4 em when it lies down). Radar, 3-D and surface charts have no free twentieth
above the data, and a logarithmic axis starts at 1 where a linear one would
start at 0. This is behind `ChartEnv.office`, which the canvas and the preview
of slides set, for charts made in Slides as well: they export without a layout.
Sheets do not set it and keep the constants they had.

**Colors nobody chose.** With a palette (the chart's colors part) further rounds
through the accents take its lightness steps. Without one, chart style 2 spreads
`floor(n / 6) + 1` rounds evenly from shades to tints, at most 70% away in linear
light, `n` being the slices or series. So from six colors on even the first six
are darker. The importer marks such a chart `shades`. The rule reproduces two
pies PowerPoint drew, with six and eight slices, and its known tables for more.

**Labels of pies**, after pages PowerPoint drew. The parts of a label are below
each other unless `c:separator` says otherwise, and a label wraps at a fifth of
the chart's width. Whole percents add up to 100 (largest remainders). "Best
fit", which is also what a pie without `c:dLblPos` has, is inside the edge when
the label stays between the sides of its slice, else outside; one that would
cover another moves straight out from its slice, or at another angle when the
chart ends there. A label outside the pie never leaves the chart. The offset of
a "best fit" label moved by hand counts from outside the pie. With
`leaderLines`, a label apart from its slice has a line to it. Doughnut labels
are in the middle of the ring.

`ChartLayout` in that file draws the flat kinds. Others are beside it:

| File | Draws |
|---|---|
| `chart-lower.ts` | nothing: it turns a histogram, Pareto or funnel into bars and lines, groups the rows of a box and whisker chart, and chooses the points of a second pie |
| `chart-of-pie.ts` | a pie of pie and a bar of pie |
| `chart-trend.ts` | nothing: least squares, moving averages and error amounts |
| `chart-extras.ts` | trend lines, error bars, drop and high-low lines, up/down bars |
| `chart-boxes.ts`, `chart-hierarchy.ts` | box and whisker; treemap and sunburst |
| `chart-deep.ts` | charts with depth, contours included |

**Depth.** `chart-deep.ts` projects a box that `view3d` turns and tilts, then
fits its corners into the plot area. With right-angle axes the front is not
distorted and depth is a slant; otherwise `perspective` is twice the angle of
view. It paints polygons from the back to the front, with no depth buffer:
correct for the boxes, ribbons and prisms of a chart, which stand in a grid.
A face is its color times 0.4 plus the cosine to one light, which was fitted to
PowerPoint's pictures (0.01 off on average) and is in another place for solids,
surfaces and pies. Of a surface each cell is two triangles, folded along the
lower diagonal and lit one by one, in a contour too. The lowest band has the
first accent, and a legend beside the plot lists the highest first.
Known differences from PowerPoint: the size of the box when the file states no
`hPercent` (it fills the area), bevels, the thickness of the walls, the length
of the slant of right-angle axes, and the height of a pie. A 3-D chart of more
than 5,000 points is drawn flat and a surface of more than 5,000 cells is
sampled. A picture lies on the four-sided faces of a solid through the `matrix`
of its mark; a cone or cylinder has the color of the series.

**Pies of pies.** Without `c:splitType` the second pie has the last third of the
points, rounded up ([MS-OI29500] 21.2.2.196). The gap is a share of the mean
width of the two ([MS-XLS] 2.4.25). No document says where the slices begin, how
wide the bar is, or how the caption of display units looks.

**Automatic classes** of a histogram follow "Create a histogram" at Microsoft
Support: 3.5 standard deviations over the cube root of the count wide, with
automatic limits three deviations from the mean.

**Loading.** The painters are part of the editor's chunk. Painting is
synchronous everywhere (canvas, thumbnails, slideshow, PDF, preview), so a lazy
painter would have to be awaited before each of them or leave a chart blank, to
save 25 kB for the rare kinds together. The chunk was made smaller where it is
safe: `PdfExporter` of `@wafflebase/docs` loads pdf-lib and fontkit with the
first export.

**Trend lines** are fitted by least squares, on logarithms where Office does so.
A curve the points do not define (too few, or not positive for a logarithm) is
left out, as in PowerPoint.

### Use by sheets

Sheets paint their charts with `paintChart`, from a `ChartFormat` they build
([charts.md](../sheets/charts.md)). Four hooks of `ChartEnv` are for such a
host and unused by slides (a fifth, `office`, is the other way round): `number` formats values, `onPoint` tells where each
value of a flat plot is drawn, `onRegion` tells where each part is (title,
legend and its entries, axes and their titles, the plot, bars, data labels), and
`sparseLabels` leaves out labels that would cover others.

`onRegion` measures the marks it reports (`chart-regions.ts`), from the back to
the front, and never changes them. An axis whose labels are not next to its line
is reported by its labels alone: a box around both would cover the bars between
them. Charts with depth report their title, legend, data labels and no axes.

Such a host passes what people type, so `valueScale` accepts any number. It cuts
limits to ±1e300, moves a minimum that is not below the maximum, and falls back
to automatic steps when the stated one makes more than 500. An axis that asks
for a logarithm is linear when its data has nothing above zero (`Scale.log` says
which it is), and ignores a limit that is not above zero.

### PPTX export

`src/export/pptx/chart.ts` writes `ppt/charts/chartN.xml` with cached values, in
schema order (PowerPoint refuses a part that is not), and an embedded workbook
with the same data in one sheet, which is what "Edit Data" opens. An import of
the result gives an equal chart. A chart without `format` is written with what
is known, and PowerPoint picks its own defaults for the rest. Chart text is
scaled like all text in a deck authored here (see
[slides-pptx-export.md](slides-pptx-export.md)).

`src/export/pptx/chart-ex.ts` writes the 2014 kinds to `chartExN.xml`. Their
frame is the choice of an `mc:AlternateContent`; applications that do not know
the part show a gray box that names the chart. [MS-ODRAWXML] gives `binSize`,
`binCount` and `axisId` text content, while the exporters of LibreOffice and
EPPlus write a `val` attribute. We write the attribute and read both.

### Fonts

`collectFontFamilies` and `collectFontUsage` include chart text (`chartTexts`),
so deck fonts load for charts and are kept on export.

### Testing

- `test/model/chart-*.test.ts`: number formats, and hostile `format` values.
- `test/view/canvas/chart-layout.test.ts`: geometry per kind, axes, labels,
  legend, and the bound on the worst stored chart.
- `test/import/pptx/chart*.test.ts`, `test/export/pptx/chart.test.ts`: each
  property read, and import → export → import equality.
- `test/view/canvas/chart-gaps.test.ts`, `test/import/pptx/chart-parts.test.ts`:
  second pies, unit captions, automatic limits, pictures, shapes over a chart.
- `test/view/canvas/chart-kinds.test.ts`, `chart-trend.test.ts`: the 2014 kinds,
  depth, extras, the curves, and the bounds of every kind.
- `test/view/canvas/chart-regions.test.ts`, `chart-typed-values.test.ts`: the
  boxes of the parts; limits, steps, trend lines and error bars as typed.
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
