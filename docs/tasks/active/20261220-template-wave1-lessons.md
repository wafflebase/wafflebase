# Template wave 1 — lessons

- Pre-register family files in index.ts before fanning out, so parallel
  authors never touch a shared file.
- Start the shared enabler (offline renderer) alongside the authors with a
  READY marker; authors wrote first and polished once it appeared, so no one
  idled.
- Ask authors to report edits needed in protected shared specs (the forms
  slug pin) instead of editing them; integrate those centrally.

## Self-review

- Round 1: blocked on design-fit (diagram lines faked from rotated text
  boxes because boards.spec allowed only sections/stickies/text — a moved
  sticky left its arrow behind), test-adequacy (no test of the offline
  sheet/board conversion) and blast-radius (routing sheet+board to sync
  would have rewritten the 12 hand-published production listings, which
  have no seed record). Fixed all three: real connector/shape elements and a
  relaxed spec with a binding check; `seed-thumbnail-source` module with
  unit tests; sync now skips any listing it did not publish.
- A spec written for the first few seeds can push later authors into
  workarounds; when a rule blocks the right element, change the rule.
- Round 2: correctness + blast-radius — the no-record skip made an interrupted first publish unrecoverable and left hand-published sheet/board listings with no managing command. The record is now written before publish, and `--adopt` hands a hand-published listing to sync explicitly (e2e 21/21 on a scratch DB).
- Round 2 (second pass): security — time-off-request collected sick/bereavement reasons from anyone with a link; now members-only (spec pins it).
- Round 3: docs — the todo's Review still described the faked diagram lines; rewritten. Loop bound reached; remaining work goes to PR review.
