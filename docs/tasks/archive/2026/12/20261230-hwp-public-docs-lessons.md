# HWP import and export on public documents: lessons

- Some official PDFs are printed two or four pages to a sheet. Page counts then
  look doubled; the ratio of the line pitches (0.5) tells them apart.
- One area per agent, each on its own copy of the same commit, merged by file
  with a three-way merge, worked: the areas together gained more than the sum of
  each (118 → 188 of 241 page counts; alone 123, 130 and 139), as one wrong line
  hides what another rule wins.
- A round trip measured only by page layout says nothing about links or other
  attributes that take no room. Compare the models too.

## Self-review of the exports

- Round 1: blocked on the link of a picture lost in HWPX (fixed) and a test that
  only asked for no exception (now asks what is drawn). Also fixed: the PDF
  painter pulled in the canvas renderer, no bound on the size of a glyph. Not
  taken: "a one-sided page margin is dropped without a word" (the editor ignores
  one too, `ownMargins`), "lists start over in a new section" (they do after any
  page break, `computeListCounters`).
- Round 2: blocked on a clip that lost its rectangle but not its `W n` when a
  number was not one (fixed: all of the call goes, except `q` and `Q`) and again
  on lists that start over in a new section, disputed as in round 1. Also fixed:
  what a header loses was counted once a section, letters without any room were
  not narrowed, a dash pattern with `NaN` passed.
- Round 3 (the last): the finding about lists was withdrawn. Blocked on a
  font or glyph the subsetter can not read, which failed the whole export
  (fixed: the font is embedded whole, the glyph is the missing one).
- Text extraction says nothing about ink. `▴` was in the text of every PDF and
  drawn in none: fontkit halves the glyph offsets of a TrueType subset, which
  breaks those after a glyph of odd length. Look at a rendered page as well.

## Import

- The place where a row is split and the place where its lines are drawn have to
  come from one rule. A middle-aligned cell drew its lines 6 px below where the
  split was computed, and the page end cut through one.
- An area that is too small shows what the rule really is. Every footer that
  fits looks the same whether it hangs from the top of its area or stands on the
  bottom; only the 21 that do not fit told them apart.
- Keep one set of documents apart by not giving agents its files. A list of
  names to leave alone was overlooked several times.

## Self-review of the import

- Round 1: blocked on a caller of `layoutRegions` in a script no gate type-checks
  (fixed), work out of proportion to the text for lines that go back in it
  (fixed), and no test of the table of widths (added: every row has 99 places).
  Disputed: "crop and resize know nothing of a turned picture"; docs have no
  crop drag, and the stored size is that of the box around it. Also fixed: the
  bound on the place of a floating picture, `hft` on a face that is not, a
  negative `textRoom` pasted, boxed numbers in quadratic time. Rejected: "a
  bordered text box loses its text" (`shapeItems` leaves it out), "U+2007 is
  skipped as a space" (it is not in `SPACES`). Left: three patterns tell the
  outline fonts of Hangul, for widths, boldness and the font table.
- A script outside every type check keeps calling the old signature. Search the
  whole repository for a changed export, not the packages that compile.
- Round 2: the dispute about the turned picture was accepted, but two more
  places paint it: the MCP preview and the DOCX export (both fixed). Also
  blocked on a trailing-blank pattern in quadratic time, a lost guard for a
  pitch of 0 %, and no test that a Hangul table takes its heading along (all
  fixed, with tests). A new field of the model needs a search for every painter
  and writer of its object, not only those of the feature at hand.
- Round 3 (the last): five of six lenses passed. The sixth asked for tests of
  the symbol widths and of two checks in the slides API (added). Left, all
  minor: `authoredSpacing` in a block without `hangulWidths`, a hanging indent
  wider than the room of its marker, image sniffing that lives in the importer.

## After the PRs

- "A fraction of a point too wide" was a rule not known yet, not noise. The files
  record where Hangul ended each line, so a guess can be scored on thousands of
  lines before any code: rounding to 0.04 pt left 14 contradictions of 87, its
  neighbours about 100. A tolerance would have hidden this and been wrong.
- Placed advances in a PDF and the widths of its embedded font can differ. Bold
  맑은 고딕 has wide glyphs and is placed at the regular widths; a table made from
  the font cost six page counts.
- The more correct sheet width made lines better and page counts worse. Measure
  both, and keep a change only if neither gets worse.
- A width table taken from another project has mistakes of its own. Compare it
  with what the PDFs place, by the face the file names: of all rows only the
  single quotes of 한양견고딕 were wrong (1 em for 0.3), and they cost two pages.
- The measuring script had an image converter without metafiles, so it never
  drew a shape. Use the converter of the app in a harness, or its pictures show
  faults that are not there, and hide those that are.
- The one document that got worse was worth more than the average: its header row
  wrapped because a word of the paragraph shape was read and thrown away. Reading
  that setting put two of the documents set aside right as well. Look for skipped
  fields (`r.skip`, an unused `r.u32()`) before tuning a width.
- A limit drawn from three cases (4 px) was wrong at the fourth (15 px). The files
  say how much Hangul cut off, so read it from all of them before choosing one.
- An existing test that fails after a new rule asks which of the two is right.
  Three of six here were tables that may not be split, which the rule had no
  evidence for; it was narrowed, not the tests.
- A symbol without a width of its own fell back to 1 em. Two of those (`▪` of 바탕
  and 굴림, `○` of 경기천년바탕) each moved a line. List what every face of the
  corpus places other than its default, instead of meeting them one by one.
- A result file read under a reused tag was of the code before the edit. Give
  every measurement a tag of its own.
- The line starts a file records can be older than its PDF. When ours differ from
  the record, look at the PDF before calling it wrong.
- Measure the exports after an import change too. Margins below 0 won two page
  counts on import and lost them again in the HWPX round trip, which clamped them.
- A new test proves nothing until it fails without its fix. Two of six here
  passed either way: a cell without a width, a cell aligned at the top.
- Tops recorded in a file count from their own page. A line recorded above the
  end of a table is beside it only when the table ends on the same page.
- "A limit of the model" and "a one-off" were said of documents nobody had taken
  apart. Looking page by page for the first extra one showed general causes in
  five of twelve: a height read without its sign, an indent wider than its cell.
- The harness skips documents a tag already has, so a tag used before returns old
  numbers without a word. Look at `todo` in its output: 0 is not a measurement.
- Have a change reviewed before it is committed. Three reviews in a row found
  regressions in fixes for the findings of the one before.
- A document that looks like a one-off may be right by luck. Two errors that
  cancel out show when one is fixed: the exact rule for page ends lost two
  documents until what stood above the first paragraph was right as well.
- Compare the place of the first paragraph too, not only the steps from one to
  the next. An error above it is the same in all of them, and shows in none.
- Check the cause of what is called a limit before writing it down. "Six need a
  change of the model" was a guess from a list: two of them had no footnote and
  no other paper, and were off for a page number that pushed the body up. Take
  the suspected cause out and measure, or count it in the file.
- Count each document once: "36 documents" added two lists that shared some, and
  was 32.
- Text that stops pushing the body can leave the paper instead: try the change
  with no margin at all, not only on the corpus, which has none like that.
- Read the log of a background run, not its exit code: that was the one of the
  last command, `echo`, and hid a browser lane that had failed.
- What is taken back has to be what was put there. Notes worked out again from
  the lines that stay were lost or came twice; a record of each step was not.
- A place in a layout, in px, means nothing in another one. Carry the place in
  the text.
- A new place to type opens every old path that writes "to the body": insert,
  split, search, auto-format. Go through the callers of the index-based writes.
- Drive a menu on a phone to the end of the task, typing included. The item
  worked, and the focus was on the button.
- A PDF whose letters look squeezed may show a substituted face. The lines were
  broken for the narrower one the file names; look for its width before looking
  for a rule that narrows letters. "No rule was found" was a wrong question.
- Before leaving a document as the only one of its kind, print the numbers: the
  overlap that ruled out the table beside the pictures was 2.5 px.
- Compare three ways: ours, the record in the file, and the PDF. Against the PDF
  alone 14 % of the lines looked wrong; most were right by the record.
- A rule made for one document needs the inputs that document lacks: margins,
  spacing, fractions of a pixel, a second section, a cell. A review found five.
- Say "each fix has a test" only after undoing each fix and watching one fail. A
  review found six without one, and a test that never reached its condition.
- "No tolerance does better" held for all faces together and was wrong for one.
  Split by face, and count refused breaks by character pair, before calling a
  difference a limit.
- The corpus score did not move while the last word of justified paragraphs with
  blanks behind it was spread over the line. A new way to end a line needs tests
  for what asks "is this the last line", not only for where it ends.
- Count what a measurement covers before drawing on it. The line ends of 243
  HWPX files were missing from "6,060 line ends", and the half that was there
  said to drop a correction that the whole says to keep.
- When Hangul goes both ways on the same widths, stop looking for the rule and
  look for the answer: the file had it recorded.
- A score sees what it measures and nothing else. Ours took the middle of a line
  box, so text 6 px low in every press release passed unseen for the whole task.
  Compare what is drawn, too.
- Time an import on the longest file at hand, not only on the corpus: a search of
  40 layouts per paragraph cost nothing in press releases and 31 s in a book.
- What a check lays out has to be what the page lays out. The line fit left out
  the marker of list items and so moved lines that were right.
- Before calling a remainder unexplained, print each case with what it would need.
  Among 85 small misses was a paragraph 15 letters off, which was the wrong font.
- The harness has to load the fonts the app loads. It had no Carlito, so text in
  Calibri was measured in Arial.
- A background command that ends in `tail` reports the exit code of `tail`. A
  failed browser run was called passed that way, in the PR text too. Read the
  result line of the log before writing it down.
