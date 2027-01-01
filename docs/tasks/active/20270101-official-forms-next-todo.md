# Ten more rounds of official forms

Rounds 12 to 21, up to 50 forms each, as in
[the first ten](20261231-official-forms-500-todo.md). The packages and the
tools stay outside the repository. Faults of the importer, the layout or the
export that the rounds show are reproduced with a failing test and fixed here
(branch `official-forms-next`).

## Rounds

- [x] Replace the three tax-reduction forms with those in force 2027-01-01
- [x] Round 12: 56 published, 1 held, the rest dropped with a reason
- [x] Round 13: 58 published, 1 held, 15 kept for an amendment or dropped
- [ ] Rounds 14 to 21 (487 new candidates chosen)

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
- [ ] "￭" (U+FFED) is drawn too wide
- [ ] The "m" of 돋움체 is wider than half an em and overlaps its neighbour in
      paper notes ("210mm×297mm[백상지")
- [ ] Text lines behind a floating chart fall below it (one form held)
- [ ] DOCX export: Word keeps an implicit tab stop at a hanging indent, so tabs of
      such a Hangul paragraph stand elsewhere than in the editor
- [ ] BMP pictures are left out when a form is imported in Node (one form, its
      pictures put in by hand)

## Review

Filled in when the pull request is opened.
