# Sheets chart editing: lessons

- A URL rewritten with `sed` for a scratch database silently did not match
  (BSD syntax), so `prisma migrate deploy` ran against the dev database. It had
  nothing to apply. Print the database name and stop unless it is the scratch
  one before any migration.
- A panel made of buttons needs its keys kept from the selected object: the
  document-level shortcut hook exempted only text fields, so Backspace on a
  panel button deleted the chart. Tests of single controls did not show it;
  doing the task with the keyboard alone did.
- `parseRef` accepts any text before the digits as a column. Check user input
  against a cell pattern first.
- After adding a CLI command run `pnpm cli build:plugin`, or `verify:fast`
  fails on the generated files.

## Self-review rounds

- Impeccable `harden` + `clarify`: 15 findings. Fixed 13 of them or in part;
  deferred the legend overflow (shared engine); kept "X-axis" in Setup, which
  is Google's name for the column picker.
- Round 1 (4 blocking): one reader of the option rules instead of two, a merge
  that cannot reach `constructor`, and a limit on styled points in all were
  fixed. `color-mix()` on a canvas was disputed: Chromium and WebKit both
  paint it (checked by reading the pixel back). It also found that typing in a
  cell with a chart selected sent Enter and Backspace to the chart.
- Round 2 (5 blocking): `sheets_delete_chart` with the id `..` deleted the whole
  tab, since `fetch` resolves dot segments; MCP now uses the `seg` of
  `@wafflebase/core/url`, which refuses them, for every tool. A limit on one
  request does not limit what a merging PATCH adds up to, so the merged chart is
  counted too. Two tests were missing (the limit of a PUT, the deletion of
  pivot tabs). The `color-mix()` dispute was not accepted: a canvas that cannot
  parse it now falls back to the color that was mixed.
- Round 3 (3 blocking, all fixed): the limit on merged styles counted points but
  not series, and read a live proxy whose keys can fail to list. Which options
  apply to which chart was written twice, in the panel and in MCP, and the two
  already disagreed; both now ask `chart-variants.ts`. When a rule is needed in
  a second package, move it there instead of writing it again.
- PR review (2 blocking, both fixed): the canvas listed `seriesStyles` of the
  live document with `Object.entries`, which throws after two people create the
  same key at once, and in a render that takes the whole sheet down. The guard
  had only been added where the last review pointed. A fix for one read of the
  document has to be looked for in every other one. A chart id such as `toJSON`
  could be stored but never read back, so such ids are refused.
