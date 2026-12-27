# Widen the PPTX comparison corpus beyond Canva decks

The 13 decks behind the 0.60% score are all Canva exports, which put everything
on the slide. They say nothing about decks made in PowerPoint: masters, tables,
charts, SmartArt, theme fonts. Two stages, as agreed with the maintainer.

The corpus is third-party and stays outside the repository
(`../pptx-corpus`, with its sources in `meta/`); findings are ported to small
synthetic fixtures.

## Stage 1: import and paint about 100 decks, no reference needed

- [x] Collect 52 English (Zenodo10K) and 53 Korean (public GitHub) decks
- [x] `compare:pptx` paints decks that have no reference as contact sheets
- [x] Import and paint all of them; count failures and import notices
- [x] Look at the sheets, classify what is broken, find the causes

## Stage 2: compare with PowerPoint

- [x] Pick about 30 decks that cover what stage 1 found
- [ ] PowerPoint PDFs of those and of the 18 synthetic decks
      (needs a PowerPoint sign-in, so the maintainer's hands)
- [ ] Baseline scores, then fix by root cause

## Stage 1 result

105 decks, 2,088 slides: no import error, no slide failed to paint. All contact
sheets were looked through. Fixed, each with a synthetic test:

- [x] Compressed embedded fonts were nearly all refused: 5 of 237 loaded, now 215
- [x] A bold font part that repeats the regular one kept text from being bold
- [x] Links with a fill of their own were not in the link color
- [x] Empty list items had a marker and took a number
- [x] `<a:sym>` turned ordinary letters into dingbats
- [x] Automatic numbers were drawn in Wingdings
- [x] Dark table-style text was lost on a dark master
- [x] A master picture covered a slide's or layout's solid background
- [x] An empty placeholder lost its layout's fill
- [x] SmartArt text angle was taken as absolute
- [x] The last paragraph's space made table rows too tall
- [x] EMF pictures drawn only by their EMF+ records were missing
- [x] The arrow bullet of Google Slides was an empty box

Open, because PowerPoint's own rule has to be seen first (stage 2):

- [ ] Autofit shrinks again below the stored scale (est. 38 slides, 11 decks);
      titles in the corpus are never stored below 90%
- [ ] `●` bullets too large when the bullet font lacks the glyph (about 41 slides)
- [ ] A bullet wider than its hanging indent covers the text (15 slides)
- [ ] Percent paragraph spacing uses the level's size, not the run's (about 16)
- [ ] Pie label placement (3 decks)
- [ ] Widths of replaced fonts, Korean ones above all (about 60 slides)
- [ ] 3 embedded fonts of one deck still do not unpack

Stage 2 files are in `../pptx-corpus/upload` (30 public, 18 synthetic). Export
each as `<name>.pdf` to `~/Downloads`, then `tools/powerpoint_ref.py` makes
`stage2/` for `compare:pptx`.
