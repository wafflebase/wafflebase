# Lessons: HWP form fidelity, rounds 3 to 6

- A `.hwp` file records Hangul's own layout: `PARA_LINE_SEG` and the height and
  width of each table. Checking a rule against those over all forms took seconds,
  and showed that a row rule right for forms 22 and 30 made form 07 longer.
- "Where rows disagree the majority wins" was a guess that passed 30 forms. The
  stored table width settled it at once: look for a recorded answer first.
- Forms no fix had seen are the honest measure. Forms 31-40 had equal page counts
  before any fix for them; their defects were in single symbols and one table.
- The measuring page has to match the app. It did not crop pictures and counted
  pages without section margins, which looked like defects of the importer.
- A limit chosen for caution (half the bottom margin) needs its reason written
  down. Nothing in Hangul has it, and the first form past it was split.
- A tolerance needs cases on both sides. A thousandth of the line fixed two forms
  and broke two: Hangul accepts 0.03 px too much and refuses 0.08 px.
- Do not measure while a commit hook runs. Tests with a time limit failed three
  commits here, each of which passed alone.
- Take numbers for symbols from the file, then look them up: U+F028A and U+F0293
  alone say nothing, but the official text `㉑` and rhwp's table agree on them.
