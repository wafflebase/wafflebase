# Docs HWP / HWPX Import — Lessons

## Research findings worth remembering

- HWP5 compressed streams are raw deflate (no zlib header).
- rhwp's npm WASM is ~30 MB: unsuitable as a runtime dep, useful as oracle.
- Hancom spec license mandates a visible attribution sentence.
- Backend `/images` rejects BMP; HWP often embeds BMP.

## Findings

- **Validate in the browser, not only Node.** The Node corpus run looked
  clean while Chrome's `DecompressionStream` silently truncated HWP 3.x
  bodies (junk after the deflate end drops the failing write's output),
  losing every HWP 3.x picture. Any decode path with a platform API must
  be checked in a real browser on real files.
- **Render against a reference, not just text coverage.** PrvText
  coverage stayed high while whole documents were struck through (HWPX
  `strikeout shape="3D"` means *off*) and table rows were 10 px too tall
  (cell padding ignored the "안 여백 지정" flag). Side-by-side with rhwp's
  SVG export caught both in minutes.
- **Units hide in flags.** HWP5 ParaShape values are 2× HWPUNIT with an
  odd value meaning character units; never trust a spec table's unit
  column without a real-file check.
- **Importer quirks surface editor bugs.** HWP runs split mid-word on
  style changes, which exposed justify stretching inside words and table
  cells ignoring letter spacing — fix those in the editor, not by
  merging runs in the importer.
- **Keep heavy importers off the main entry.** Exporting the HWP importer
  from `@wafflebase/docs` pushed the eager slides chunk over budget; a
  subpath entry (`@wafflebase/docs/hwp`) keeps it lazy.
- A demo container sized with `position:absolute; inset:0` breaks once the
  editor sets `position: relative` on it; give it an explicit height.

## Self-review

- Round 1: blocked on security/blast-radius (HWPX links skipped the script-scheme guard) and test-adequacy (HwpImporter.import untested end to end, metafile painter untested, bitmap converter test vacuous, HWP 3.x drawing/box objects untested). Fixed: one allowlist `safeHref` in the mapper for every reader (http/https/mailto/tel, bare www.), end-to-end importer test, painter/converter/HWP 3.x drawing tests.
- UI check: `/impeccable clarify` on the HWP upload copy found errors without a recovery step, jargon ("no fallbacks") in the success line, and an unclear "sections merged" notice; all three rewritten (en + ko).
- Round 2: blocked on an unbounded HWPX `mimetype` read (fixed: never inflate an entry over 256 bytes; test spies on inflation), untested readHwp5 corrupt-section recovery (fixed: 5 tests), Hancom notice missing from the product UI (fixed: account settings footer), and the hyperlink finding again (disputed: scheme allowlist `safeHref` is in the shared mapper, end-to-end HWPX test proves script links are dropped).
- Round 3 (bound reached): hyperlink rebuttal upheld (finding overturned). New blockers fixed without a 4th round: HWP5 table grid unbounded (declared counts clamped to stored cells, grid bounded by maxTableCells), HWPX zip reads trusted the declared size (now `readEntryCapped` counts inflated bytes and aborts), later-section headers/footers dropped silently (new `sectionHeaderFooterDropped` notice). These fixes are unreviewed by the panel; flagged in the PR.
- Post-PR `/code-review high`: 3 important findings, all fixed with tests that fail without the fix. (1) Font maps indexed plain objects with file-supplied names, so `constructor`/`toString` returned prototype functions; look-ups now check own keys only. (2) Page-number fields outside headers/footers painted a literal `#`; they are now kept only inside headers/footers (including their tables) and counted as dropped fields elsewhere. (3) A valid empty deflate stream was rejected as corrupt; an empty result now fails only when the stream did not end cleanly. Lesson: any lookup keyed by text from the file needs an own-key check, and a placeholder inline is only safe where the renderer substitutes it.
