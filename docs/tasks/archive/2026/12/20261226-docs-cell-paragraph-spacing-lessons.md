# Paragraph spacing and vertical margins in docs table cells: lessons

- Row heights in the source file can show what Word does when Word is not at
  hand: two cells in one row that add up to the same total only with a given
  rule are strong evidence for it.
- A new stored attribute needs every place that lists the old one: grep for the
  sibling key (`padding`) across all packages. The REST validator was missed
  until that search.
- Look at the files that got worse, not only at the total. One of five was a
  pagination bug that the smaller rows had exposed.
- Self-review round 1 blocked on three. Fixed: bullets in a cell kept the gap
  the body closes (`contextualListSpacing` was not passed on), and the preview
  test also passed on the old code. Disputed: spacing as a new amplifier, since
  one line at the font and line-height bands is already over 150 times taller.
- Run a new test against the old code before trusting it.
- Self-review round 2 overturned the disputed finding and blocked on one: the
  merged-cell test was an inequality that held without the spacing too. It now
  pins exact positions. Also fixed: `w:type="nil"` margins read as zero.
- Self-review round 3 (the last) blocked on one: the preview test had a single
  row, where the row offset is 0. It now checks the second row, and fails when
  the offset is dropped.
- The PR's own bot review found what three local rounds missed: spacing puts the
  lines of two columns out of step, and a row split then cut through one. When
  a change moves lines, check every consumer that assumes they line up.
