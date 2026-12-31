# XLSX fidelity — lessons

- Probe an importer with the file shapes Excel itself writes, not only what our
  exporter or openpyxl writes. Neither writes shared formulas, so no round trip
  ever showed that they were lost.
- A second table of the same colors drifts. The exporter first took palettes as
  an option while the frontend kept its own; both now read
  `CHART_FIXED_PALETTES`.
- Run the backend from a fresh worktree only after building `notes` and `board`
  too; `nest start` type-checks against their `dist`.
- Impeccable `clarify` on the report messages: terms agree between import and
  export. "N comment(s) skipped" names no reason, on purpose: it covers empty,
  oversized and unreadable comments alike.
- Self-review round 1: blocked on two docs findings (the todo still showed the
  work as open; ticked), the series color rule written twice (now
  `chartPaletteStep` in `model/workbook/chart-colors.ts`), and no test for links
  on spilled cells (added; it fails without the guard). Also fixed: addresses
  inside a longer user name, uncounted single comments, and image types taken
  from the response header instead of the bytes.
- Self-review round 2: one lens blocked, on the round 1 docs finding carried
  over for the Korean page. Disputed: the code and the todo both show the
  features as done. Fixed two of the notes: a validation rule showing through one
  that did not fit, and a chart lost to its hidden rows.
- Self-review round 3: blocked on links of shapes, which kept `user@host`
  addresses that cell links refuse, and on no test for the order of worksheet
  elements. Both fixed. One writer with two link gates needs both compared.
- CodeRabbit on the PR: 18 findings, 17 fixed with tests. Declined: leaving out a
  turned shape whose box crosses the edge of the sheet. Excel has no place left of
  column A, and every other object is moved to the edge there, not dropped.
- Most of those were one mistake: the exporter decided by a part of the data (the
  first series, the cached points, the first name) what holds for all of it. When
  data is cut to a limit, name what still has to look at the rest.
- CodeRabbit answered the fixes: two were too narrow. The size limit of an array
  formula looked at the ranges, and `TRANSPOSE` inside `MMULT` got around it; the
  style of an unnamed point was looked up by row names only, and also for named
  ones. Test a limit against a nested form, and a fallback against both axes.
  The size limit then missed `MUNIT` in `MMULT`: it now estimates the work, refuses
  what it cannot estimate, and spends one budget per sheet.
