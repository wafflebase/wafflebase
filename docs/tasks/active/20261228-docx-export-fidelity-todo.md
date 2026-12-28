# Keep lists, links and merged cells in DOCX exports

A round trip of a 100-file local DOCX corpus (third-party, not in the
repository) through our exporters and importers showed what is lost.

- [x] CLI: DOCX import failed for 15 of 100 files (`replaceChildren` is not in
      xmldom)
- [x] CLI: DOCX export failed for every document with an image (JSZip cannot
      read a `Blob` in Node)
- [x] DOCX export: lists, links, cells merged both ways, vertical alignment,
      letter spacing
- [x] DOCX export: fonts of Korean text, of empty paragraphs and of pictures
- [x] DOCX import: files exported up to v0.7.4 keep the cells beside a merged one
- [x] HWP import: side margins of a cell (`padding`) apart from `paddingY`
- [x] Run the corpus again, without shims, in Node and in Chromium
- [x] Design docs
- [x] Self-review (three rounds)
- [x] PR: https://github.com/wafflebase/wafflebase/pull/1396

## Result

| DOCX → DOCX → import | before | after |
| --- | --- | --- |
| files the CLI could import | 85 | 100 |
| same text | 95 | 100 |
| list items kept | 0 of 746 | 746 |
| links kept | 0 of 164 | 164 |
| fonts lost, of 21193 runs | 1477 | 25 |
| same page count | 83 | 95 |

## Not done here

- Hangul in a run whose only font is Latin (`Calibri`) is still written with
  Noto Sans KR, on purpose: it is what the editor paints.
- HWPX round trips keep the page count of 83 files; not looked into.
- Negative left indents are not exported.
- Opening the files in Word or Hangul is unverified; neither was available.
- A run of built-in numbers takes the marker look of its first item, and a
  first-line indent of a list item is not written: Word has no place for either
  beside a marker of the level.
- An empty bullet or built-in number loses bold and italic: on the mark they
  would make Word draw the marker so, which the editor does not.
- Number schemes beyond decimal, letters and roman (Thai, Hindi, Hebrew,
  full-width...) are right in the file, but our importer reads them back as text.
- DOCX and HWPX exports each walk the lists to find where one starts over.
- After `z.` the editor counts `aa.`, `ab.`, Word `aa.`, `bb.`: the list stays a
  live one in Word instead of keeping the editor's label.
