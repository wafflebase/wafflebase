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
- [ ] Gap analysis by parallel agents, one deck group each, plus an OOXML audit
- [ ] Fix every confirmed root cause (list below, filled from the analysis)
- [ ] Re-measure, update design docs, self-review, PR
