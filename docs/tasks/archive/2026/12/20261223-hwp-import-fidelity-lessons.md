# HWP import fidelity — lessons

- Compare an import against rhwp (`rhwp dump`, `dump-pages`, `export-svg`)
  before guessing: the visible header in Hangul was not the one the
  importer chose, which no amount of layout tuning would have fixed.
- HWP header/footer controls accumulate: a later control of the same
  apply kind replaces the earlier from its page on.
- Measure before fixing a suspected cause: the font-width theory looked
  obvious from a screenshot but was wrong; layout simulation with real
  widths showed the overflow came from table row heights.
- rhwp `dump` prints raw stored HWP5 paragraph values (2× HWPUNIT);
  compare against `dump-pages` or the SVG, not `dump`.
- Parallel worktree agents start from `main`, not the current branch;
  tell them to fast-forward to the feature branch first.

## Self-review log

- Round 1: blocked on correctness (cell last-line trim cut to font size
  and moved the baseline), test-adequacy (ellipse/arc/curve paths
  untested), security (master-page refs unbounded; per-shape rasterize
  fan-out uncapped). Dispatched three parallel fixers (table layout,
  shapes, master pages) incl. non-blocking master-page order and group
  scaling findings.
- Round 2 (3 rebuttals adjudicated: last-line trim, master-page bit
  order, resized groups): blocked only on security — synthetic drawing
  EMF bypassed the byte budget. Added `maxDrawingBytes`, XML-only
  master-page refs, removed an unbounded spread. Kept dedup after the
  cap (pre-encode cap check would drop duplicates of kept drawings).
- A test that passes with the fix reverted proves nothing: the first
  non-XML master-page test passed either way (parse failure skipped it);
  asserting the byte budget made it discriminate.
- Round 3 (bound reached; 3 lenses still blocking): fixed the CLI PDF
  measurer missing a Gothic A1 alias (a real blast-radius regression from
  the font change), added `maxDrawingPixels`, added HWP5/HWPX line,
  ellipse, arc and curve decode tests, and dropped the duplicated
  polygon closing vertex. Disputed: DOCX `readOnOff` "0 is falsy" — the
  string "0" is truthy, test pins it. Deferred to the PR body: caret
  geometry in centred merged cells, empty-cell trim, DOCX export of
  `keepTogether`.
- A render harness on MemDocStore hides persistence gaps: letterSpacing
  was never written to the Yorkie tree, so the live app lost it on save.
  Check the store round trip, not only the in-memory model.
- Measure against the reference renderer at glyph level before mapping a
  unit: 자간 is a percent of each glyph's advance, and Hangul's space is
  half an em, which a font-size-relative letterSpacing cannot express.
- Round 4 (`--force`, branch reworked by the second wave): five distinct
  blockers, all fixed. Half-em spaces ignored 글꼴에 어울리는
  빈칸 (the finding blamed Latin faces; the flag is the real rule); PDF painted no letter/word spacing though it measured both; a
  centred merged-cell line straddling a page break lost its lower slice;
  crop baking decoded pictures of any size; the CLI Gothic A1 alias had no
  test. Not re-reviewed: past the bound, so a person takes it from here.
- When a measurer learns a new advance, grep every painter for it. The
  Canvas and the PDF share measurement but not drawing.
- A review finding names a symptom, and its premise can be wrong. Gating
  half-em spaces by face name, as the finding suggested, re-wrapped a cell
  of the sample. The re-render caught it; unit tests had not.
