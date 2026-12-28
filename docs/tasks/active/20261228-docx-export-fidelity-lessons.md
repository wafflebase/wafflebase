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
