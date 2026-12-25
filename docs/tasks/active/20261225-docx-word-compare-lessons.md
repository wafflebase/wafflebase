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
