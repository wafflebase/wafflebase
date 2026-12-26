/** Guide topic `sheets`: building a spreadsheet. */
export const SHEETS_GUIDE = `# Sheets

## Structure

- One table per tab, starting at A1, one header row, one record per row.
  No blank spacer rows or columns inside the data.
- Units go in the header, not the cells: "Revenue (USD k)", "Latency (ms)".
  Cells hold plain numbers so formulas and charts work.
- Inputs, calculations and outputs in separate, named tabs when the model
  is larger than one screen.
- Sources: a dedicated "Source" column, or a "Notes" tab listing each
  source with an as-of date.

## Formatting

- Header row bold and frozen: \`sheets_format_range\` (bold) and
  \`sheets_set_dimensions\` (freeze_rows: 1).
- Number formats on whole columns: currency, percent, dates, thousands
  separators. Same decimals within a column.
- Column widths that fit the content (\`sheets_set_dimensions\`).
- Statuses and thresholds: \`sheets_add_conditional_format\`, not fixed
  fills, so the colour follows the value when it changes.
- Few colours, each with one meaning.

## Formulas

- Write formulas, not computed values, for anything derived:
  \`=SUM(B2:B13)\`, \`=C2/B2\`.
- Formulas recalculate when someone opens the sheet (recalcPending), so
  do not read back a formula result in the same session and treat it as
  final.

## Charts

- One chart per question. Write the conclusion as a sentence in a cell
  above the chart ("Q3 signups grew 24% on Q2") and the question it answers
  in its title.
- \`sheets_add_chart\`: line for trends over time, bar for comparing
  categories, scatter for relationships. Pie only for 2–4 parts of a
  whole. \`horizontal\` for long category names, \`stacking\` for totals
  made of parts, \`line_columns\` with \`right_axis_columns\` for a rate
  over amounts. \`data_labels\` only with few values.
- Change a chart, do not add a second one: \`sheets_list_charts\`, then
  \`sheets_update_chart\`. Set in \`options\` only what the message needs:
  \`seriesStyles\` to color the one series or point it is about,
  \`valueAxis\` for a title with the unit or a compact format.
- Chart data comes from the table; do not duplicate the same numbers in a
  second table next to it.

## Consistency

The same number in a doc, deck and sheet must match. The sheet is usually
the source: when it changes, update the doc and deck that quote it.
`;
