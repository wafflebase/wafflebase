# Import and export gaps — lessons

## Self-review rounds

- Impeccable `clarify` on the Export menus and toasts: "Not in the file: 1
  formula (exported as values)" contradicted itself. Values now have their own
  sentence, "Saved as values: …".
- A menu's rows are pinned in more than its own test
  (`site-header-phone-slots.test.tsx`). Running only the touched folders
  missed it; the commit hook caught it.

- Round 1 (`spec-to-pr.mjs review`): three lenses blocked. Fixed: a stored
  tab without a `type` made the workbook "have no sheets"; the WebP path of
  the HWPX image fetcher had no test; HWPX was offered as finished although
  no one has opened a file in Hangul, so its menu row now says beta. Also
  fixed from the minor findings: values under a merge, a refused formula's
  value typed as computed, a tab without a worksheet missing from the report,
  pictures fetched for a header that is not written. Disputed: "a scheme list
  restarts at a nested level" is what `computeListCounters` does too.
- Round 2: one lens blocked, disputed. "An empty even header strips the header
  from even pages" is what the editor shows: `regionKeyAt` picks the even
  region whenever it exists. A test pins it. Fixed from the minor findings:
  pictures in row-spanned cells, a spill claiming another anchor's cells, the
  home page's format sentences, the beta note in the CLI skill.
- Round 3: clean, and the round 2 dispute was upheld for this branch. Left as
  known limitations: `wafflebase notes import` has neither the 4 MB nor the
  UTF-8 check of the app, and the CSV guard is a copy of the CLI's.
- The maintainer then had the beta label removed, so HWPX is offered like any
  other format. That no file has been opened in Hangul stays in the design doc
  and the PR.
- The review on the PR found eleven more, all real, each reproduced by a failing
  test first (one was wording). Three patterns: a retry must not overwrite a
  document that people can already open; an exporter has to ask the evaluator's
  and the grid's own rule (built-ins win over parameters, every merge hides)
  instead of a set collected over the whole formula or file; and state read
  after an `await` can be gone.
- A persisted Yorkie field can be missing whatever its TypeScript type says.
  Look at how the existing readers default it before reading it strictly.
