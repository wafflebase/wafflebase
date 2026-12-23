# HWP 장평 (character width) import

Follow-up to `20261223-hwp-import-fidelity` (PR #1357), which still dropped
장평 with an import notice.

- [x] `InlineStyle.charScale`: measure, Canvas, PDF, CRDT, clipboard, named
      styles, DOCX `w:w` both ways
- [x] HWP import maps 장평, with 자간 and spaces scaled by it; notice removed
- [x] Render the sample on canvas and as PDF, compare with rhwp
- [x] PDF: draw U+223C as `~` (it was a box)
- [x] Re-review the round 4 fixes of #1357 and fix what it found
- [x] Three rounds of independent agent review, findings fixed

Not done, left to a person after the merge:

- `/self-review` panel (not run; see the lessons file)
- Signed-in import, save and reload

## Review

- The sample still lays out in 2 pages with rhwp's line breaks. Its one 장평
  run (`또는`, 90 %) is narrower on canvas and in the PDF.
- Not verified: a save and reload in the signed-in app (GitHub-only login).
