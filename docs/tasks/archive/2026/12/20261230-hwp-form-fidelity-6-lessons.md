# HWP form fidelity, round 12: lessons

- Look at a low score before believing it. Form 123 scored 51.5 % and form 127
  91.4 %, and both have mostly circled numbers the PDF stores without text.
- The file holds Hangul's own answer. `LineSeg` gave 1.332 em for 맑은 고딕 and
  1 em for every other face in one pass over 129 files; the PDF gave only a
  distance that could have had several causes.
- The import settled merged cells from the top and the layout did not. A rule
  needed in both places has to be checked in both.

## Self-review

Round 1 blocked on the face of the middle dot. A CSS chain in a stored-looking
style field works on the canvas only; hosts that look a font up by name miss it
without a word. Round 11's bot comments were fixed in the same pass.

Round 2 blocked on two. A spread of a whole text into a call (`push(...text)`)
throws from about 100,000 characters on, and a stored document can have that. And
a line could start with a fixed-width space; the review argued from our own rule
for spaces, the forms settled it: of 1,536 line starts Hangul recorded none is one.

Round 3 approved in all six lenses.
