# Import, filling, export and editing of official forms

**Created**: 2027-01-02

What the last six rounds of official forms (450 forms) needed by hand, and what
their reports left open, mended in the product. One pull request; five parts
that touch different files.

## Parts

- [x] **Import**: the private-use symbols of Hangul that still print as crossed
      boxes (U+F0039, U+F0852, U+F0853 and Wingdings U+F0E0–U+F0E2); pictures
      placed from the page stay with a table that moves to the next page; BMP
      pictures are kept when a form is imported in Node
- [x] **Preparing a form**: runs of spaces become tab stops, and blanks get
      spacing and line height an answer can use. It runs when a form package is
      made, not on every import, so that an imported file keeps its own text
- [x] **DOCX export**: text enlarged in Word is not cut off where that costs no
      page; tabs of a hanging Hangul paragraph stand where the editor has them
- [x] **Editing**: a panel with the blanks of a form: what each is, its help,
      going from one to the next, and answers that leave the printed words in
      their place
- [x] **Editor and PDF**: an imported Hangul document breaks its lines at the
      same places in the editor and in the PDF

## Checks

- [x] Each fault is reproduced by a test that failed first
- [x] Published forms before and after: 1,737 forms, blank and filled, have the
      same pages, line breaks and fills as on `main`
- [x] `pnpm verify:self`, self review, one pull request (#1427)

## Not in scope

- Replacing published forms. A stored form keeps the content it was made with.

## Left open

- DOCX: nothing was opened in Word. About half of the paragraphs may grow with
  larger text; the rest keep an exact pitch. Without 돋움 on the machine a
  paragraph with the least pitch may get higher and add a page.
- Preparing a form: signature lines that need cells joined, blanks over several
  lines, underlined blanks and tick boxes stay for a person.
- Filling in the editor: not tried with a Korean IME, a phone's own keyboard, a
  screen reader, or two people at once.
- Import: in linked-pension-payment-claim the arrowheads are about 5 mm above
  their lines, since the split table is cut elsewhere than in Hangul; RLE BMPs
  stay left out.
- Line breaks: Latin kerning, and lines that are full to 0.05 px.
- Line breaks: a word longer than its line, of letters of very different widths
  in a face we do not know, can break one letter apart in editor and PDF: its
  spacing is an average over the whole word.
