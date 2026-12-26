# Fix what still looks wrong in imported DOCX files

The 100-file corpus (third-party, not in the repository) was measured on main
at e17bcb98a. Of 89 files with a credible page count stored by Word, 52 match
and 37 do not (25 one page long, 5 more than one, 7 short). First pages of 18
files are visibly broken, 9 of them outside those 37.

## Work, one agent and worktree each, merged here into one PR

- [ ] A. Painting: text left of the margin is clipped (4 files), automatic text
      color is unreadable on dark fills (4), list numbers overlap (1)
- [ ] B. Floating pictures, text boxes and tables land in the wrong place or
      order (6), a page made only of shapes is blank (1)
- [ ] C. Column sections are stacked in one column, text overlaps (2)
- [ ] D. Page counts: fonts, line pitch, document grid
- [ ] E. Page counts: tables, paragraphs, pagination
- [ ] Merge, re-measure the corpus, look at the pages again
- [ ] Design docs, verify, self-review, PR
