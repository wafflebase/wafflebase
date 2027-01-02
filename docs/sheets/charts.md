# Add a chart

> Documentation index: https://wafflebase.io/docs/llms.txt

Turn a range of cells into a bar, line, area, pie, or scatter chart, and place images on a sheet.

A chart reads its cells every time it draws, so it updates as soon as you change the data.

::: info Before you start
- You need edit access. Viewers see charts and images but can't add or change them.
- Select at least 2 rows and 2 columns. Include the header row so the chart can name its series.
- Images: PNG, JPEG, GIF, or WebP, up to 10 MB. Larger images are shrunk to fit.
:::

## Insert a chart

1. Open the sheet and select the data, including the header row. For example, select **A1:C7**.
2. Click **Insert chart** (the bar chart icon) in the toolbar.

A bar chart appears beside the data: to the right, or below it when there is no room. Its title comes from your headers, for example `Revenue and Cost by Month`, or `Chart` when the range has no header row. The **Chart editor** panel opens on the right.

![Bar chart placed to the right of its monthly data, with the Chart editor open on Setup](https://wafflebase.io/docs/images/sheets/charts-insert.png)

### On a phone

Tap **More formatting options** (⋮) at the right end of the toolbar, then select **Insert chart**. See [Use Wafflebase on a phone](https://wafflebase.io/docs/start/phone.md).

## Change the chart type and data

1. Open the **Chart editor**. If it's closed, double-click the chart, or click the chart's menu (⋮) and select **Edit chart**.
2. On the **Setup** tab, set the options you need:

   | Option | What it does |
   |---|---|
   | **Chart type** | **Bar chart**, **Line chart**, **Area chart**, **Pie chart**, or **Scatter chart** |
   | **Stacking** | For bar and area charts. **Stacked** puts the series on top of each other, **100% stacked** shows each one's share |
   | **Horizontal bars** | For bar charts. Bars run from left to right, which leaves room for long category names |
   | **Donut** | For pie charts. Cuts a hole in the middle |
   | **Source sheet** | The sheet the data is on. Choose another one when the original sheet was deleted |
   | **Data range** | The cells the chart plots. Type a range such as `A1:D20` and press `Enter`, or click **Use selected range** |
   | **Switch rows and columns** | Draws each row as a series and each column as a category |
   | **Use first row as headers** | Whether the first row names the series. Wafflebase detects this from your data until you set it |
   | **X-axis** | The column used for category labels, or **None**. Called **Label column** for a pie chart |
   | **Series** | The columns plotted as values. Use the arrows to reorder them. A pie chart has a single **Value column** instead |
   | **Leave out hidden rows and columns** | Skips rows and columns that are hidden or filtered away |
   | **Empty cells** | Leaves a gap, draws a zero, or connects the values around the gap |

The chart redraws as you change each option.

## Change how a chart looks

Click the chart once to select it, then click the part you want to change: the title, the legend, an axis, a data label, or a series. The **Chart editor** opens that part when you double-click it. You can also open the **Customize** tab and pick a section yourself.

| Section | What you can change |
|---|---|
| **Chart** | Background, color palette, text, gap between bars, hole size of a donut, alt text for screen readers |
| **Title** | Title, subtitle, and their text. Double-click the title on the chart to type over it |
| **Series** | Color, line width and style, markers, trendline, and error bars of one series |
| **Axes** | Title, minimum and maximum, step, logarithmic scale, order, gridlines, slanted labels, and number format |
| **Legend** | Position and text |
| **Data labels** | Whether values are shown, where, what they say, and their number format |

An option that shows **Auto** follows your data. Clear a field, or click the reset button beside it, to go back to **Auto**.

### Highlight one bar, dot, or slice

1. Click the series on the chart, then click the bar, dot, or slice again. Only that point is outlined.
2. Double-click it, or open **Series** in the **Chart editor**, and choose a **Point color**.

The color stays with the category name, so it follows the category when you sort the data. When two rows have the same name, both get the color.

### Combine bars and lines

In a bar chart, choose a series under **Customize** > **Series** and set **Show as** to **Line** to draw it over the bars. Horizontal bar charts don't have this option.

When a line counts something else than the bars, such as a rate next to amounts, select **Right axis** to give it its own scale. Line charts have the same option. On **100% stacked** bars, lines always use the right axis.

### Reuse a style

1. Open the menu (⋮) of a chart that looks right and select **Copy style**.
2. Open the menu of another chart and select **Paste style**.

Colors, text, and lines are copied. The data, titles, and axis limits of the other chart stay as they are.

## Move, resize, duplicate, or delete a chart

1. Click the chart to select it.
2. Do one of the following:
   - To move it, drag the chart. Press an arrow key to nudge it.
   - To resize it, drag an edge or a corner handle.
   - To duplicate it, press `Ctrl+D` (`Cmd+D` on Mac), or select **Duplicate chart** in the chart's menu (⋮).
   - To delete it, press `Delete` or `Backspace`, or select **Delete chart** in the menu.

When a part of the chart is selected, `Delete` removes that part. Press `Esc` to go back to the whole chart.

## Insert an image

1. Click the cell where the image should start.
2. Click **Insert image** (the photo icon) in the toolbar and choose a file.

The image appears at that cell. You can also paste an image, or drag an image file onto the grid to drop it where you release it.

To move an image, drag it. To resize it, drag a corner handle to keep its proportions, or an edge handle to stretch it. To delete it, select it and press `Delete`, or right-click it and select **Delete image**.

### On a phone

Tap **More formatting options** (⋮), then select **Insert image**.

## Known limitations

- A chart whose range holds no numbers shows `Not enough numeric data in <range>`. Pick a range that includes a numeric column.
- Data labels that would overlap are left out. Make the chart larger to see more of them.
- To replace an image, delete it and insert a new one.

## Related

- [Pivot tables](https://wafflebase.io/docs/sheets/pivot-tables.md) to summarize data before you chart it.
- [Conditional formatting](https://wafflebase.io/docs/sheets/conditional-formatting.md) to highlight values in the cells themselves.
- [Troubleshooting](https://wafflebase.io/docs/start/troubleshooting.md#select-at-least-2-rows-and-2-columns) if Wafflebase says `Select at least 2 rows and 2 columns.`
- [Keyboard shortcuts](https://wafflebase.io/docs/sheets/keyboard-shortcuts.md) for nudging and deleting objects.
