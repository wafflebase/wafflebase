# Compare imported DOCX pages with Word's: lessons

- Compare a page with itself before trusting a score. The slide comparison gave
  15% on identical text pages: `pdftoppm` moved the picture by one pixel, and a
  thin stroke half a cell off changes shade. Slides hide this; body text does
  not.
- The first explanation, a bad PDF converter, was wrong: another converter gave
  the same score. Measuring the ink bounds of each stage found the cause.
- Calibrate with vector PDFs. A reference made from a bitmap is blurred when
  rasterized, and thin table lines then differ although nothing moved.
- A measurer that pairs paragraphs one to one turns every split paragraph into
  dozens of false differences. Compare the old and new importer's output block
  by block, and explain each block that is gone.
- Four agents on one parser conflict in the same loop. Merge each as it ends,
  keep the tree that was merged, and take later work as a diff from that tree.

## Self-review rounds

- Round 1, correctness: a ruler drag could store the pushed margin, because it
  compared two snapshots of the margins to find the side dragged. The ruler now
  says which side it was. Also fixed: page numbers in right-to-left lines, the
  preview's layout budget for headers and footers, hidden pictures uploaded.
  Not an issue: Hangul imports reserve the header band in the margin already;
  none of 31 samples with a header or footer had its body pushed.
- Round 2, correctness and blast radius: a round 1 fix broke the comparison
  tool, and it was committed because its run was not checked; scripts are not
  type-checked, so running them is the only check. The background test used the
  page size before turning it, which led to an older bug: landscape files opened
  as portrait. Comparing values with the XML could not show that; the picture
  could. A ruler margin dropped inside a tall header is now left alone.
- Round 3: nothing blocking.
- PR review (CodeRabbit), 14 findings: 13 fixed. `w:vanish` is a toggle, but only
  between the paragraph and the character style (ECMA-376 17.7.3), not along a
  `basedOn` chain as the comment had it. Not fixed: a ruler drag while header
  and footer both exceed the cap of the page.
