# Keep lists, links and merged cells in DOCX exports: lessons

- Test the newest `main`: HWPX export had landed hours before, and the checkout
  at hand lacked it.
- jsdom hides what Node lacks. Both CLI failures were invisible to the docs
  suite, and a comment in the CLI suite explained the image failure away as a
  test problem. Code shared with the CLI needs a test in plain Node.
- An exporter and an importer can each be tolerable alone and lose text
  together: the extra `w:vMerge` cells made our importer push real cells out.
- Compare fields, then pages. The fields showed what was lost; only the pages
  showed that fonts, not these fields, decide the page count.
- A paragraph mark is formatting too: in Word it alone gives an empty line its
  height. Restoring its font, and Korean font names, moved 11 files to the right
  page count; lists, links and merges had moved one.

## Self-review

- Round 1: blast-radius blocked on headers having no numbering relationship of
  their own. Disputed: ECMA-376 Part 1, 11.3.9 and 11.3.11 allow it from the
  main part only. Fixed of the minor ones: characters XML cannot hold in font
  names, an empty `w:tcPr`, one place that takes scheme names apart (`．` was
  lost), a stale HWP fixture, missing tests.
- Before round 2, a fresh reviewer found that old exports still lost text where
  merges stand side by side, and that a plain list inside a numbered one started
  it over. Both fixed. The first legacy test had one merge only: a repair for
  old files needs their shapes, not one example.
- Round 2: the dispute held. Correctness blocked on text: characters XML cannot
  hold were dropped from attributes only. Fixed with the HWPX exporter's
  `stripIllegalXml`, along with the order of `w:rPr` and missing tests. Not
  taken: `paddingY: 0` is stored as `"0"`, so it does survive.
- Round 3, the last: test-adequacy blocked on the check that tells old exports
  from Word's own files. Test added; it fails without the check. No fourth
  round, so this commit has tests but no panel verdict.
- PR review: a too wide continuation cell was taken for part of the merge above
  it, and `sizeShare` of a marker was lost. Fixed. The proposed guard also asked
  for no open merge in the column, which breaks old exports with merges side by
  side; two tests say so.
- PR review, second pass: resolving `sizeShare` had fixed the marker size of the
  first item on the whole list; a share of 1 now leaves it to each paragraph
  mark. A link target XML cannot hold is not written, a `gridSpan` below 1 is
  no span, and a leftover continuation cell keeps its text where it fits.
