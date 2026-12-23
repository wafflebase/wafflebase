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
- [x] Fix every confirmed root cause (list below, filled from the analysis)
- [ ] Re-measure, update design docs, self-review, PR

## Root causes found

A. Text engine
- [x] A1 `lnSpc/spcPts` ignored. PowerPoint: pitch = L, first baseline = 0.75 L
      whatever the font or size (860 boxes, median error +0.5 px)
- [x] A2 trailing space counted when wrapping and when aligning
- [x] A3 words break where a run ends (`Don|ec`)
- [x] A4 no break after a hyphen
- [x] A5 Hangul breaks by word; PowerPoint breaks by syllable
- [x] A6 bullets: authored glyph dropped, list indent added on top of `marL`
- [x] A7 `scaleBlocks` does not scale letter spacing

B. Inheritance (master -> layout -> slide)
- [x] B1 placeholder frames that live only on the master
- [x] B2 list levels: bullets, indents, spacing, size
- [x] B3 default run size (18 pt) and `+mn-lt` / `+mj-lt` fonts
- [x] B4 inherited run colour, bold, italic
- [x] B5 `bodyPr` anchor, insets, autofit and their OOXML defaults
- [x] B6 master / layout decoration shapes, `showMasterSp`
- [x] B7 `bgRef` backgrounds

C. Shapes and pictures
- [x] C1 picture outline stroke
- [x] C2 `svgBlip` ignored, low-resolution PNG fallback drawn
- [x] C3 gradient strokes vanish
- [x] C4 dash patterns and caps
- [x] C5 translucent slide background not composited on white
- [x] C6 `mc:AlternateContent` vanishes
- [x] C7 tint / shade inverted
- [x] C8 flips lost inside groups
- [x] C9 flowchart preset aliases
- [x] C10 `grpFill`, `pattFill`
- [x] C11 hidden shapes and slides shown
- [x] C12 `<p:pic>` placeholder frames
- [x] C13 one upload per reference instead of per media part

D. Tables and text direction
- [x] D1 table styles (`tableStyles.xml`, built-in Medium Style 2)
- [x] D2 `bodyPr` `vert` and `wrap="none"`

E. Fonts
- [x] E1 embedded fonts (`embeddedFontLst`)
- [x] E2 text widths cached before the fallback face loads
