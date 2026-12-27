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

## Result

77 of 89 files match Word's page count, up from 52; the page counts are off by
12 pages in total, down from 48. The other 12, each off by one page:

- Text beside a floating table or text box has no place in the model:
  ko-101122b84aba (one page longer than before this work), en-000cf39c346c
- Word stored counts that the fonts named in the file do not give. The likely
  reason is a machine without them, which the file cannot tell:
  ko-0b3e5fee96f9, ko-076e43a2a9a9
- A page is over- or underfull by one to three lines, cause not found:
  en-000308bc296a, en-000407cd6c79, en-000c2f182dad, ko-0b6dafc666a8,
  ko-036150fbc3d8, ko-0f54a0dfe924, ko-107500a82f34, en-0008ea8f8d8e

## Left for later

- Text that runs beside tables, pictures and boxes
- A first page of its own for later sections; pages of different sizes
- `w:tblCellSpacing`, bar tabs
