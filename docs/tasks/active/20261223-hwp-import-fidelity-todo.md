# HWP import fidelity follow-ups

Sample: `공공기관 서식한글 개발 및 보급 계획.hwp` (HWP 5.0, 2 pages in
Hangul/rhwp, 3 pages after import). Compared against rhwp's SVG render
and the importer IR dump.

## Problems found

1. Header picks the wrong control. The section has two `머리말(Both)`;
   Hangul (and rhwp) let the later one replace the earlier, so the visible
   header is empty. `chooseHeaderFooter` takes the first (a floating table),
   which then overflows the 10 mm header area onto the body. The report
   counts it as an "even/odd header dropped".
2. A treat-as-char table that Hangul never splits is split row-wise at a
   page boundary (table attribute bits dropped; model has no keep-together).
3. Drawing objects dropped: an arrow shape inside a table cell, and the
   master page (바탕쪽) text box "공공서식 한글에서 작성된 문서입니다." is
   dropped silently.
4. Suspected font width; measurement disproved it (web faces run
   narrower than Hancom faces). The real cause of the page-1 overflow was
   table height: 346 px vs Hangul's 226.5 px (see E).

## Plan (parallel agents, one worktree each, merged into this branch)

- [x] A. Header/footer: last control of each apply kind wins; report counts
      redefined vs even/odd separately; master page text boxes go to the
      header when it is empty, otherwise reported.
- [x] B. Table keep-together: model field + CRDT attr + pagination moves a
      table that fits one page whole to the next page; HWP maps
      treat-as-char / page-break=none; DOCX maps `w:cantSplit`.
      Design doc update.
- [x] C. Simple drawing shapes (arrows, rectangles, lines) rasterized to an
      inline image instead of dropped.
- [x] D. Font mapping: measure Hancom face widths vs available web faces
      and map to the closest-width face the editor ships.
- [x] E. Table heights: empty paragraphs keep their 1 pt char shape;
      `TableData.cellLayout: 'hwp'` drops the 20 px row floor for stored
      heights, the gap after a cell's last line, and centred merged-cell
      row growth. Sample 12×9 table 346 → 226.6 px (Hangul 226.5), title
      80.2 → 70.4 px (70.4); the table fits page 1.
- [x] F. Indent scaling check: importer already halves HWP5 2× values;
      rhwp `dump` prints raw values. Comment + design note only.
- [x] Merge, regression test with the sample's structure, verify:fast,
      self-review, PR.

## Review

- Six agents (A–F) in separate worktrees; merged into this branch with
  two design-doc conflicts resolved by keeping both sections.
- End-to-end on the sample (real importer → layout → pagination with
  Chromium widths): 2 pages like Hangul (was 3); header is the master
  page text; both tables `keepTogether` + `cellLayout: 'hwp'`; 12×9 table
  226.6 px (Hangul 226.5); the arrow becomes an inline image.
- D's mapping change (Hancom sans → Gothic A1) is a measured width
  improvement, not what fixed this sample.
- Self-review: 3 rounds (bound). Round fixes: cell last-line trim kept
  (disputed with measurements), master-page read bounds, drawing caps
  (count, bytes, pixels), shape decode tests, CLI PDF Gothic A1 alias.
- Second wave (after the PR opened): merged-cell caret/selection placed
  where painted; empty-cell trim and DOCX keepTogether round trip; HWP 3.x
  shapes; master-page text placed where Hangul draws its box; first-line
  alignment width; symbol PUA chars, heavy faces bold, "- N -" page
  numbers; dotted/dashed/double borders; Hangul 0.85 em cell baseline;
  baked picture crops; Hangul 자간 + half-em spaces via `wordSpacing`, and
  letter/word spacing now persisted in Yorkie (letterSpacing was lost on
  save — the likely cause of the extra wraps in the user's screenshot).
- Real-browser render (Playwright + editor, MemDocStore) matches rhwp's
  pages line for line.
- Still not done: 장평 (approximating it overlaps glyphs), PDF export
  ignores letter/word spacing (pre-existing), number formats other than
  decimal for page numbers, shadows/gradients drawn flat.
