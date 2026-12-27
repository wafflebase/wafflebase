# Fix what still looks wrong in imported DOCX files

The 100-file corpus (third-party, not in the repository) was measured on main
at e17bcb98a. Of 89 files with a credible page count stored by Word, 52 match
and 37 do not (25 one page long, 5 more than one, 7 short). First pages of 18
files are visibly broken, 9 of them outside those 37.

## Work, one agent and worktree each, merged here into one PR

- [x] A. Painting: text left of the margin is clipped (4 files), automatic text
      color is unreadable on dark fills (4), list numbers overlap (1)
- [x] B. Floating pictures, text boxes and tables land in the wrong place or
      order (6), a page made only of shapes is blank (1)
- [x] C. Column sections are stacked in one column, text overlaps (2)
- [x] D. Page counts: fonts, line pitch, document grid
- [x] E. Page counts: tables, paragraphs, pagination
- [x] Merge, re-measure the corpus, look at the pages again
- [x] Design docs, verify, self-review, PR
- [x] Found after the merge: a picture's crop (`a:srcRect`) was ignored, so
      cropped pictures came out squeezed (4)

## Second round, in the same PR

- [x] Headers and footers of the first and of even pages
- [x] Tab stops, leaders, default stops, size of the paragraph mark
- [x] Table styles, repeated header rows, exact row heights, row splitting
- [x] Pictures over and behind the text, columns that go over a page
- [x] Review comments on the first round
- [x] Found while going through what still differed: top and bottom margins of
      a section, empty paragraphs that only end one, place of floating tables

## Third round, in the same PR

- [x] Paragraphs beside floating tables, empty lines beside boxes
- [x] Width of Korean lines, half-em spaces, spaces that shrink
- [x] Space of a multiple line height at the foot of a page, hidden table rows

## Result

82 of 89 files match Word's page count, up from 52; the page counts are off by
8 pages in total, down from 48. The other 7:

- ko-0d2d4ec5d28d (7, Word 9): two of the page breaks Word stored are inside
  hidden text, so it counted with that text showing. Not comparable.
- en-000cf39c346c (2, Word 1): a text box over the bottom margin. The model has
  no floating text.
- ko-076e43a2a9a9 (2, Word 1): fits one page only with Korean lines of 1.34 em;
  the font it names has 1.73. A machine without the font would explain it.
- ko-0b6dafc666a8 (1, Word 2) and ko-0b3e5fee96f9 (3, Word 4): Word's breaks
  need taller lines than the fonts they name. Also not told by the file.
- ko-036150fbc3d8 (6, Word 5): 11 px over on page 3. Leaving out the space after
  the footer's last paragraph fixes it, but no other file supports that rule.
- ko-0f54a0dfe924 (16, Word 17): lines with Latin letters hold a little more
  than in Word. The Latin widths of its font are not known here.

## Left for later

- Floating text; text that runs on below the table or picture beside it
- Trailing spaces split over two runs can start a line, in every document
- A first page of its own for later sections; pages of different sizes
- `w:tblCellSpacing`, bar tabs
