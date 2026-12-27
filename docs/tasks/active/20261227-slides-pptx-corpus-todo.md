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
- [x] PowerPoint PDFs, exported with PowerPoint for the web: 24 public and 9
      synthetic decks. Six public decks are missing, five of them over the
      10 MB upload limit; the other synthetic ones PowerPoint refuses to open
      or to export
- [x] Baseline scores (347 slides, mean 3.16% after the first fixes)
- [x] Fix the main differences by root cause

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

Then, with PowerPoint's pages to measure:

- [x] Autofit shrank text a second time: 195 of 883 bodies, now 0
- [x] `●○■` bullets came from a full-width font
- [x] A bullet wider than its hanging indent covered the text
- [x] Percent paragraph spacing used the level's size, not the paragraph's
- [x] Pie label placement and rounding
- [x] Replaced fonts were much wider (Corbel, Consolas, Korean sans)
- [x] The last 3 compressed fonts unpack

## Stage 2 result

Same 27 decks and 347 slides before and after: mean 3.16% to 1.93%; 245 slides
better and 22 worse by more than 0.1, the worst by 1.2 (a Hancom font neither
side has). All 33 decks: 2.30%. The Canva decks went from 0.60% to 0.58%, and
the 105 public decks still paint without a failure.

- [x] Tables that name no style have PowerPoint's black grid; more built-in styles
- [x] Text stood a few pixels low when line spacing was under 100%
- [x] A shape that shows the slide background (`useBgFill`) was green
- [x] Bullet sizes of Wingdings and picture bullets; bold of automatic numbers
- [x] Light heading fonts, weight names, Hangul 1 em wide, heavy Korean gothic
- [x] Korean words kept whole (`latinLnBrk`), hanging marks, kerning as the file says
- [x] Chart plot area and axis steps, pie colors, surface bands
- [x] WordArt on a circle, path gradients, the bell blend of two-color gradients
- [x] Picture outlines outside the picture; pictures of no size are not drawn
- [x] The editor loads a deck's own catalog fonts on opening, not only for export

Known and left:

- The first list item of ko-cb2ebbc76fc1 s9 and a header of en-590825fb714c
  wrap once more than in PowerPoint (0.4 pt too wide)
- "Dark Style 1" tables, `textButtonPour`, gradients on concave shapes
- No open face has the widths of Tw Cen MT, Gill Sans MT or Yu Gothic UI
- The fill behind a transparent picture; connector gradients under arrowheads
- PowerPoint for the web leaves SmartArt without a saved drawing blank or draws
  another layout, so syn-vector (29%) and syn-charts2 s5-7 measure nothing

PDFs go to `~/Downloads/<name>.pdf`; `../pptx-corpus/tools/powerpoint_ref.py`
turns them into `stage2/` for `compare:pptx`.
