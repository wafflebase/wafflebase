# Close the rendering gap between imported PPTX decks and PowerPoint

Imported decks lose formatting PowerPoint shows. The gap is measured, not
eyeballed: 13 Canva-exported decks (174 slides) were rendered by PowerPoint for
the web (PDF export) and by our importer + slide renderer, and compared pixel
by pixel with `pnpm frontend compare:pptx`. The corpus is third-party and stays
outside the repository; every finding is ported to a small synthetic fixture.

Baseline: mean difference 4.83% per slide, worst slide 82.9%.

## Plan

- [x] Comparison tool (`packages/frontend/scripts/compare-pptx.mjs`)
- [x] `xsd:boolean` spelled `true`/`false` (bold, italic, flips, `txBox`, merges)
- [x] `prst="line"` on a `<p:sp>` becomes a connector, not a filled rectangle
- [x] Picture outlines (`clip`) and positive `fillRect` insets
- [x] Gap analysis by parallel agents, one deck group each, plus an OOXML audit
- [ ] Fix every confirmed root cause (list below, filled from the analysis)
- [ ] Re-measure, update design docs, self-review, PR

## Root causes found

A. Text engine
- [ ] A1 `lnSpc/spcPts` ignored. PowerPoint: pitch = L, first baseline = 0.75 L
      whatever the font or size (860 boxes, median error +0.5 px)
- [ ] A2 trailing space counted when wrapping and when aligning
- [ ] A3 words break where a run ends (`Don|ec`)
- [ ] A4 no break after a hyphen
- [ ] A5 Hangul breaks by word; PowerPoint breaks by syllable
- [ ] A6 bullets: authored glyph dropped, list indent added on top of `marL`
- [ ] A7 `scaleBlocks` does not scale letter spacing

B. Inheritance (master -> layout -> slide)
- [ ] B1 placeholder frames that live only on the master
- [ ] B2 list levels: bullets, indents, spacing, size
- [ ] B3 default run size (18 pt) and `+mn-lt` / `+mj-lt` fonts
- [ ] B4 inherited run colour, bold, italic
- [ ] B5 `bodyPr` anchor, insets, autofit and their OOXML defaults
- [ ] B6 master / layout decoration shapes, `showMasterSp`
- [ ] B7 `bgRef` backgrounds

C. Shapes and pictures
- [ ] C1 picture outline stroke
- [ ] C2 `svgBlip` ignored, low-resolution PNG fallback drawn
- [ ] C3 gradient strokes vanish
- [ ] C4 dash patterns and caps
- [ ] C5 translucent slide background not composited on white
- [ ] C6 `mc:AlternateContent` vanishes
- [ ] C7 tint / shade inverted
- [ ] C8 flips lost inside groups
- [ ] C9 flowchart preset aliases
- [ ] C10 `grpFill`, `pattFill`
- [ ] C11 hidden shapes and slides shown
- [ ] C12 `<p:pic>` placeholder frames
- [ ] C13 one upload per reference instead of per media part

D. Tables and text direction
- [ ] D1 table styles (`tableStyles.xml`, built-in Medium Style 2)
- [ ] D2 `bodyPr` `vert` and `wrap="none"`

E. Fonts
- [ ] E1 embedded fonts (`embeddedFontLst`)
- [ ] E2 text widths cached before the fallback face loads
