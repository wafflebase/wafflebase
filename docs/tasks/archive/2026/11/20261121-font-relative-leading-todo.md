# Line spacing is a multiple of the single line, in Docs and Slides

Design docs:
[docs-named-styles.md — Leading is font-relative](../../../../design/docs/docs-named-styles.md#leading-is-font-relative),
[slides.md — Line spacing is a multiple of PowerPoint's single line](../../../../design/slides/slides.md#line-spacing-is-a-multiple-of-powerpoints-single-line)
Measurements: [lessons file](20261121-font-relative-leading-lessons.md#step-0-measurements-2026-11-21-chrome-100-zoom-dpr-2)

Text in Docs reads cramped next to the same document in Google Docs or Word,
and Slides text is tighter than Google Slides or PowerPoint at the same
setting. Seen on wafflebase.io in the "Meeting Notes" template: wrapped lines
and consecutive bullets nearly touch.

The cause is `assignLineHeights` (`packages/docs/src/view/layout.ts`), shared
by docs, slides, board and the text-box editor. It sets a line box to
`multiplier × fontSize`, which is CSS's `line-height`. Every product we claim
parity with multiplies a **single line** instead, and step 0 measured what
that single line is:

| Host | Single line (measured) | Our "1.15" today | Theirs |
| --- | --- | --- | --- |
| Google Docs / Word | font-dependent: Arial 1.149 em, Roboto 1.200 em, Nanum Gothic 1.625 em | 1.15 em | Arial ≈ 1.32 em |
| Google Slides / PowerPoint | 1.2 em for every font | 1.15 em | 1.38 em |

We already disagree with ourselves at both file boundaries:
- the DOCX exporter writes `w:line="276" w:lineRule="auto"`, which Word reads
  as 1.15 single lines;
- the PPTX importer multiplies only the *absent* `<a:lnSpc>` case by 1.2
  (`PPTX_SINGLE_LINE_HEIGHT`). An explicit `<a:spcPct val="90000"/>` becomes
  0.9 em instead of 1.08 em, and `Math.max(1, …)` then floors it to 1.0. The
  exporter writes our em value back as a percentage of a single line, so a
  round trip grows every line 1.2×.

## Decisions

- **One engine seam.** `computeLayout` options gain
  `singleLineMetrics(fontFamily) → { above, below }` in em. Absent means
  today's CSS leading, exactly. A line's single height is the tallest `above`
  plus the tallest `below` among its runs, the spacing multiplies it, and the
  extra goes below (`LayoutLine.baseline`). Each host supplies its rule: docs
  a per-font table; slides and board stay on the default.
- **Docs metric:** the browser's normal line height (typo metrics under
  `USE_TYPO_METRICS`, else hhea, line gap included), ×1.3 for CJK fonts, as
  measured over ten families (lessons, second round). The first guess,
  GDI's `max(win, hhea)`, was disproved by Open Sans. Ratios go in a build-time table generated from
  the font files, so the browser, Node pagination, PDF export and slides lint
  agree regardless of web-font load timing. The table has a **measured
  override layer**: Nanum Gothic measures 1.625 in Google Docs and no metric
  in its file explains that, so CJK fonts are measured, not computed. The
  ratio follows the run's *declared* family (measured: Hangul in an Arial run
  keeps Arial's ratio). Unknown families fall back to Arial's ratio.
- **Docs data:** no change, no migration. Stored values already mean "single
  lines", the way DOCX import and export read them; only the renderer was
  wrong. Every docs document reflows once, and that is the fix.
- **Slides data (revised 2026-12-25):** stored values stay in em and convert at
  the edges, which #1361 already does for PPTX. The first plan marked decks
  (`meta.lineSpacing`) and converted every stored one. It was dropped: the
  conversion is pixel-identical by construction, Slides has no line-spacing
  control where the unit would show, and it brought a migration, a two-editor
  race and unit conversion on every paste between decks.
- **Glyph placement:** docs follows the measurement. The first baseline is at
  `lineTop + externalLeading + winAscent`, and the extra multiplier leading
  goes below the text. Slides placement is not measured yet and is unchanged.
- **Floor:** Docs floors the product at the font size. On slides the floor stays
  for unmarked paragraphs, because imports before #1361 stored percentages
  unconverted (their 0.9 means 1.08 em). The importer marks the values that do
  mean less than the font size (`BlockStyle.tightLines`).
- **Board:** out of scope by request. Nothing on a board changes, except that
  tight text pasted from a slide stays tight.
- **Out of scope:** the dark-mode page colour (`#2b2b2b`) and the template's
  spell-check squiggle. Both came up in the same review and are tracked as
  separate tasks.

## Rollout: two PRs, each green on its own

### PR 1: engine seam + Docs

- [x] **0. Measure Google Docs.** Arial, Roboto, Nanum Gothic, Hangul fallback,
      glyph placement (see lessons).
- [x] 0b. Measure the remaining CJK families in the curated docs list (filter
      `FONT_CATALOG` by `scripts` ⊇ `korean`/`japanese`/`chinese-*`) in Google
      Docs at 72 pt Single and record them as overrides. Spot-check two more
      Latin fonts (Georgia, Verdana) against the formula.
- [x] `singleLineMetrics` option on `computeLayout` / `assignLineHeights`
      (absent = CSS leading); move the floor to the product.
- [x] Ratio table: a generator script reading the curated + catalog font files
      with fontkit, the override table, a committed generated module in
      `@wafflebase/docs`, and a drift test next to the font catalog's own.
- [x] `DOCS_LAYOUT_OPTIONS.singleLineMetrics = docsSingleLineMetrics`.
- [x] Docs paint path: baseline at `lineTop + externalLeading + ascent`, extra
      leading below. Covers `paintRenderRun`, list markers, underline/strike,
      caret and selection rects, and the PDF exporter's text placement.
- [x] Tests: `assignLineHeights` in both modes, mixed sizes on one line,
      unknown family, a regression test pinning the **measured** Google Docs
      pitches from the lessons file, pagination (fewer lines per page), PDF
      agreeing with `paginateLayout`, and slides/board layouts unchanged.
- [x] `docs-named-styles.md`: the "line box (px)" column with measured values,
      and the status flipped to shipped.

### PR 2: Slides

Checked against `main` after #1361, which converts `spcPct` by 1.2 on import and
export and lays out exact spacing.

- [x] PPTX `lnSpc` round-trips exactly at 70, 80, 90, 100 and 150%.
- [x] Lines under 1 em import, lay out, autofit and copy as such
      (`BlockStyle.tightLines`), and docs drops the mark on paste.
- [x] Existing decks: unmarked blocks lay out as before; two rendered slides (90%
      spacing, and a stored value under 1) are byte-identical to `main`.
- [x] Before and after renders of a deck PowerPoint shrank to fit, in the PR.

Not done, and not needed for the pitch (left as known limitations of #1369):

- Measure where PowerPoint puts the baseline inside a percentage-spaced line.
  We centre the glyphs in the line box.
- A line-spacing control in Slides. There is none; it has to show and store
  multiples of 1.2 em.
- By-word and by-letter animations clip each word at its line box
  (`anim-units.ts`), so tight or exact-pitch lines lose descenders while the
  effect plays. Needs the lines painted apart.
- Decks imported before this keep their old spacing until re-imported.

### Every PR

PR 1 status: goldens regenerated (only the 8 `docs-mixed-font-size-*` images
changed: the shared baseline holds and the text sits about 1 px higher, with
the extra leading now below it); `verify:fast` green; before/after captured in
the docs demo (`packages/docs` `vite`). Carets, inline images, spell squiggles
and comment highlights hang from the content box (`LayoutLine.textHeight`,
`lineContentBottom`), so the extra spacing below a line stays empty, while
selection and find highlights still cover the whole line. Open question: an
inline image sits on the bottom of the text box (the descender line), as it
did before; whether Google Docs puts it on the baseline instead is not yet
measured.

- [x] Regenerate the visual goldens (`pnpm verify:browser:docker`) and review
      each changed image by eye. (PR 1)
- [x] `pnpm verify:fast` (#1182, #1369).
- [x] Before → After: #1182 has the 393×659 Docs pair. #1369 changes no UI
      chrome and compares renders of a deck in a table instead.
- Not run, by either PR's own account: the manual smoke in `pnpm dev`, and
  opening the DOCX and PPTX exports in Word or PowerPoint.
- `/self-review` ran in part. #1182: rounds 1–2, with round 3 stopped by a
  usage limit. #1369: the local panel could not run; the cloud panel and a
  separate code review did.

## Review

Shipped in #1182 (Docs) and #1369 (Slides), on top of #1361.

## Risks

- **Every docs document repaginates**, by about 15% for Arial and much more
  for a document set in a CJK font (Nanum Gothic ≈ 1.4× today). This is the
  intended fix; call it out in the release notes.
- **Table drift:** a font added to the catalog without regenerating
  `font-metrics.data.ts` silently gets Arial's line. The drift test in
  `font-metrics.test.ts` fails on any catalog family missing from the table.
  A CJK font gets the ×1.3 rule from its catalog `scripts`. Windows-only
  families have no file: 맑은 고딕 / 바탕 size from their stack's fallback
  (Noto Sans KR / Noto Serif KR), Cambria from Arial, so an imported Korean
  DOCX set in Malgun Gothic paginates differently from Word.
  That needs a follow-up with measured values.
- **Slides version skew:** an old client ignores `tightLines` and draws such
  lines at 1 em, as before, until it reloads.
