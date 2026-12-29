# HWP import: statutory form fidelity, round 2 — lessons

- Measure on forms the fixes have not seen. Round 1 was 10 of 10 on its own
  forms and 8 of 10 on the next ten.
- A measuring page must load every face the app loads. Without the 돋움체 face
  the same code scored 92 % instead of 97 %.
- When a number falls after a fix, look for the error the old bug was hiding:
  the right list indent lowered form 02 until the syllable widths were right.
- Agents working apart can fix one cause twice. Read the merged code path for
  each rule both of them touched; the tests of both passed with it doubled.
- "The import is wrong" and "the painting is wrong" look the same on screen.
  Comparing the model's border segments with the PDF's first showed that pale
  lines were a painting problem.
