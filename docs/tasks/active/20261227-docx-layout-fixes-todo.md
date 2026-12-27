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
- [ ] Design docs, verify, self-review, PR
- [x] Found after the merge: a picture's crop (`a:srcRect`) was ignored, so
      cropped pictures came out squeezed (4)

## Result

69 of 89 files match Word's page count, up from 52; the page counts are off by
21 pages in total, down from 48. Three files got a page longer:

- en-0001ce58b20a: its first-page header is shown on every page
- ko-06519d92aeef: the empty last paragraph no longer fits a full page
- ko-101122b84aba: pictures Word draws behind the text take room of their own

## Left for later, each needs a model change of its own

- Objects that float over the text, columns longer than a page, tab stops
- A header or footer of its own for the first page
- Conditional table formats (`w:tblStylePr`), repeated header rows, rows of an
  exact height that cut off their content
