# Lessons: retake the docs screenshots

- Give the capture stack its own database, buckets and ports. The shared
  Postgres container has few connections to spare, so cap the Prisma pool.
- The API key dialog shows the key twice: in the key field and in the
  `export WAFFLEBASE_API_KEY=` block. Mask both before the shot.
- Match menu items by their whole name. "Move to…" also matches "Move to
  Trash", and "Resolve" also matches the "Resolved" tab.
- A peer's name label covers the cell above its cursor for a few seconds.
  Wait for it to fade before the shot.
- Re-encoding with `pngjs` (RGB, deflate level 9) took 12% off and kept every
  pixel; no palette tool was needed to stay under 300 KB.
- Bullets in a 1920-wide slide sit on the text when the list uses the built-in
  indent, which is a fixed 36 px. The sample decks use explicit margins.
- One person in two open tabs shows up as two avatars. Take the shots of one
  document one at a time, with a pause for the last session to leave.
- Select text for a comment by keyboard or by measured text range. A mouse drag
  between guessed points ends in the middle of a word.

## Self-review

- Round 1 (fresh reviewer, all 93 images against their pages): a deck that was
  not in the theme its alt text named, highlights cut mid-word, doubled
  avatars, sample data that looked fake, and four pages that send readers to a
  toolbar button that sits behind ⋮ at 1440 px with the sidebar open. All fixed.

## Checks

- Run `pnpm verify:fast` in a shell without the capture stack's variables:
  `YORKIE_RPC_ADDR` turns on Yorkie tests that are skipped by default.
- Do not run it while taking screenshots. A five-second limit in the WMF import
  tests fails on a busy machine.
- Read its own exit code. `verify; tail log` reports the exit code of `tail`.
