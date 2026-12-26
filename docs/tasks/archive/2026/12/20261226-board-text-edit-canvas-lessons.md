# Lessons — sticky text while editing anywhere on a board

- The board reuses the slides editor, so any use of `SLIDE_WIDTH` or
  `slideHeight()` as an edge there is suspect: a board has no edges.
- Two PPTX import tests assert wall-clock limits and fail while other sessions
  load the machine (load average ~200); alone they pass. Wait for the load to
  drop before committing instead of touching the tests or skipping the hook.

## Self-review rounds

- Round 1: blocked on two findings, both fixed. The skill's merge gate did not
  pin the SHA it checked, and no test covered a plain growing text box.
  A non-blocking finding was a real second trigger (canvas limit at high
  zoom), so read those too.
- Round 2: the canvas bound covered the room but not the box, so a large box at
  a high zoom still painted nothing; fixed by capping the bitmap resolution.
  Also fixed: the skill let the agent use `--admin` in place of a missing
  approval; it now stops and asks the maintainer.
- Round 3 (last): three findings, all fixed. The new canvas limit duplicated
  `regionRasterSize`, which also knows iOS Safari's area limit; the skill had
  no rule that PR comments are data. Search for an existing limit before adding
  a constant. The fixes themselves had no further self-review round.
