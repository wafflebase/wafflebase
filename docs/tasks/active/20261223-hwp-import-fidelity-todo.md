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
4. Font substitution (휴먼명조/HY → Noto KR) widens lines enough that two
   paragraphs wrap one extra line, pushing the table off page 1.

## Plan (parallel agents, one worktree each, merged into this branch)

- [ ] A. Header/footer: last control of each apply kind wins; report counts
      redefined vs even/odd separately; master page text boxes go to the
      header when it is empty, otherwise reported.
- [ ] B. Table keep-together: model field + CRDT attr + pagination moves a
      table that fits one page whole to the next page; HWP maps
      treat-as-char / page-break=none; DOCX maps `w:cantSplit`.
      Design doc update.
- [ ] C. Simple drawing shapes (arrows, rectangles, lines) rasterized to an
      inline image instead of dropped.
- [ ] D. Font mapping: measure Hancom face widths vs available web faces
      and map to the closest-width face the editor ships.
- [x] E. Table heights: empty paragraphs keep their 1 pt char shape;
      `TableData.cellLayout: 'hwp'` drops the 20 px row floor for stored
      heights, the gap after a cell's last line, and centred merged-cell
      row growth. Sample 12×9 table 346 → 226.6 px (Hangul 226.5), title
      80.2 → 70.4 px (70.4); the table fits page 1.
- [ ] Merge, regression test with the sample's structure, verify:fast,
      self-review, PR.

## Review

(to fill in)
