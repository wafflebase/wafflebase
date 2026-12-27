# Lessons: widening the PPTX corpus

- The Common Crawl index is a poor source of Korean decks: 327 blocks of
  `*.kr` held one PPTX. One deck per public GitHub owner gave 54 in two minutes.
- A fixture written from the reader's own understanding of a format proves
  nothing. The MTX test font had the same wrong field order as the reader, so 28
  tests passed while 213 of 214 real fonts were refused. Try one real file first.
- One source of decks hides whole classes of bugs: Canva does not compress its
  fonts, has no links, and never uses table styles.
- `docProps/thumbnail.jpeg` is slide 1 as PowerPoint drew it: a free reference,
  though sometimes stale or blank.
- Fixing one bug can uncover the next: once fonts loaded, a duplicated bold part
  turned bold text regular. Repaint and look again after each fix.
- Get the reference early. Saved heights and thumbnails suggested an autofit
  floor; PowerPoint's pages showed it keeps the saved scale as it is.
- A synthetic deck has to open in PowerPoint before it proves anything. Several
  of ours are repaired with blank slides, or refused.
- PowerPoint for the web replaces fonts too. Check `pdffonts` before calling a
  width wrong.
- The commit hook's timing and socket tests fail when other agents load the
  machine. Run the named files alone before blaming the change.
- A rule read off one deck is a guess. `latinLnBrk` held for 42 breaks in one
  corpus and broke 26 lines in another: PowerPoint heeds it in text marked as
  Korean only. Score a second, unrelated corpus before keeping a rule.
- The comparison tool paints through the export path, which loads every font.
  It could not show that the editor did not load a deck's catalog fonts.
- With several agents in one tree, a score mixes their work. Ask each for its
  change off and on in one snapshot, or a regression has no owner.
- A reference can be wrong: PowerPoint for the web draws SmartArt without a
  saved drawing as something else. Look at the page before chasing its score.
- Self-review round 1: one blocking finding, fixed. The grid of tables that
  name no style also reached our own older exports, which never named one; they
  are told apart by two missing parts. With `docProps/app.xml` alone, Google
  Slides files were taken for ours too: re-scoring the corpus showed it. A default changed on import
  has to be checked against files we wrote ourselves.
- An independent reviewer then found seven more, which the lenses had not:
  our own shrinking text came back unfitted after export and import, and
  numbering, bar charts and pie labels of native content had changed. A change
  meant for imported files needs one test with content that is not imported.
- Self-review round 2: one blocking finding, a missing test of the marker's own
  font on the canvas, added.
- Self-review round 3: two blocking findings. Text on a path was shrunk by its
  wrapped lines but painted on one; the wrap is now decided in one place for
  canvas, lint and preview. The other (Hangul slices labelled in Google's CSS)
  does not happen in the real stylesheet; accepted all the same as it is cheap.

## After the merge

- A gap was filed under "known and left" without counting who uses it. A count
  over the corpus found the fill behind a picture in 8 of 105 decks. Count
  before calling a gap small.
- Self-review of that fix, round 1: the server preview never fetched a picture
  used as the fill, because its dry run has no pictures. Fixed.
