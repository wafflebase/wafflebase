# Lessons: official forms, 500 more

- Decide who writes a form before anything else. One in eight picks by title
  was written by an office, a hospital or an association.
- A help text is where harm is prevented: attachments, who may act for whom,
  what a consent shares and with whom, penalties, time limits. Most must-fix
  findings of rounds 1 and 2 were missing help, not layout.
- A certificate block written by a lawyer, doctor or office inside the form is
  person-only; left open, an agent would write the certificate itself.
- Test blanks with the ordinary long answers (법정대리인, a full address,
  2026. 12. 21.), not with the sample that was chosen because it fits.
- Compare an odd-looking page with the official PDF before fixing it: the
  overlapping titles and the wrapped 이사장 were the government's own.
- Parallel builds from many agents plus another session's tests drove the load
  average to 200 on 10 cores. Limit builds with a lock in the tool itself, not
  by asking each agent to be careful.

- **A card is drawn from a package, so any later edit makes it stale.** Four
  titles were changed after the cards of round 3 were drawn; production refused
  those forms and the round stopped after 39 of 44. The publish script now
  compares times before it uploads anything.
- **Not refused is not the same as readable.** A long address ran into the
  phone line below it and no check spoke, because each line fitted its own
  cell. The long-answer test now also looks for words over each other.
- **A form without a date is not a broken download.** 32 forms were dropped
  before anyone looked at the official page: it prints none. The date of the
  rule (enacted, or rewritten in full) is on law.go.kr.
- **Copy a card and its manifest together.** One card was redrawn alone and
  production refused it, because the manifest still held the old hash. Redraw
  the round, or check the hashes before the upload.
- **The PDF is not the editor.** Two lines of the visa form fitted in the PDF
  and wrapped in the editor, whose fonts are wider. `wraps.sh` lays every form
  out with the editor's fonts; it found one more in 532 published forms.
