# Ten more rounds of official forms

Rounds 12 to 21, up to 50 forms each, as in
[the first ten](../../../active/20261231-official-forms-500-todo.md). The packages and the
tools stay outside the repository. Faults of the importer, the layout or the
export that the rounds show are reproduced with a failing test and fixed here
(first `official-forms-next`, then
`official-forms-round-15`).

## Rounds

- [x] Replace the three tax-reduction forms with those in force 2027-01-01
- [x] Round 12: 56 published, 1 held, the rest dropped with a reason
- [x] Round 13: 58 published, 1 held, 15 kept for an amendment or dropped
- [x] Round 14: 58 published, 2 kept for an amendment, 17 dropped (4 of them the
      same joint insurance form under another law)
- [x] Round 15: 75 published, 2 dropped, 1 kept for an amendment, 1 moved to
      round 16
- [x] 26 live forms with old conversion faults (missing drawings, squeezed
      labels) replaced on the maintainer's word; one of the 27 needed nothing
- [x] Round 16: 71 published, 7 dropped (issued by an office, 17 pages, a
      support scheme nobody confirms as open), 1 kept for an amendment of
      2027-05-01
- [x] Round 17: 72 published, 6 dropped (reliefs that ended in 2018 to 2020, a
      chart that does not import, a PDF printed at 4/5 size, 15 pages)
- [x] Round 18: 75 published, 3 dropped (2 issued by an office, 7 pages)
- [x] Round 19: 73 published, 5 left out (8 pages, sent between offices, a support
      scheme that seems over, 2 whose files did not download whole)
- [x] Round 20: 77 published, 1 dropped (issued by an office)
- [x] Round 21: 73 published, 7 left out (3 of more than 6 pages, 1 filled in by
      an office, 2 without official files, 1 for losses of 2021 only)

## Fixes

- [x] Lines set closer than their text is high keep Hangul's baseline
- [x] Drawings of equal shape each keep their own place (boxes of flow charts)
- [x] Arrows of reversed lines point the right way; elbow connectors bend
- [x] Private-use arrows, seal mark and white numbers
- [x] Space after a list number that has an indent of its own
- [x] Tabs of a hanging paragraph go to the next regular stop
- [x] The form store reads only the forms asked for; a push reads only the law
      of the others
- [x] Divided text (나눔) fills its last line between the words
- [x] The hint of a field nobody filled is left out, as Hangul prints it
- [x] Filled lines end where their last character ends, whatever its letter
      spacing
- [x] A space in a run of its own is widened once, not twice
- [x] A wide text box under several columns of a group has a row of its own, so
      the flow chart above it keeps its columns (liquor sales licence)
- [x] "￭" (U+FFED) takes half an em, as in the official PDFs, not a whole one
- [x] The "mm" of a paper size gets glyphs of its own width instead of letters on
      top of each other ("210mm×297mm[백상지", 546 forms)
- [x] A soft hyphen in the text prints as the hyphen Hangul draws (the boxes of
      approval and waste code numbers, 2 forms)
- [x] A word that a right tab ends at the edge of its line no longer falls to the
      next one over a rounding error ("(서명 또는 | 인)" in the editor, 2 forms)
- [x] So does a picture that a right tab ends there; boxes that start left of their
      group keep their order (both from the review of the branch)

## Left open

Found in the rounds, each in one or two forms, and not mended here:

- Page-placed pictures of a paragraph that also holds a table stay on the
  page before when the table moves to the next page (2 forms, set by hand)
- Text lines behind a floating chart fall below it (one form held)
- DOCX export: Word keeps an implicit tab stop at a hanging indent, so tabs of
  such a Hangul paragraph stand elsewhere than in the editor
- A circle with a number in it, drawn as an ellipse with text inside the line
  (16 to 24 of the seafarer form), imports as the bare number. One of 1,369
  files has them; they were put in by hand
- BMP pictures are left out when a form is imported in Node (one form, its
  pictures put in by hand)
- Eleven published forms break a signature label in the editor but not in the
  PDF. The right-tab fix does not reach them; the forms themselves need a mend.

## Review

- #1420, merged 2027-01-01: the fixes of rounds 12 to 14. Page counts of 689
  forms were the same before and after. The automated review was rate limited
  and left no findings.
- #1421, merged 2027-01-01: the fixes of rounds 15 to 19. The automated review
  named three faults of the new rows and widths (place of boxes that start left
  of their group, text lost past 256 columns, U+FFED in the HFT faces); all three
  were right and have tests.
- Row for a wide box: 1,044 Hangul files imported before and after, 4 documents
  differ, only the licence looks different, no page count changes.
- Result: rounds 12 to 21 published 688 forms; 1,272 are public. The backend with
  #1421 was deployed on 2027-01-01.
