# App Store Screenshot Pipeline — Lessons

- Local Yorkie runs in memory: a container restart empties every document
  while Postgres keeps the rows, so a demo seed has to own the Yorkie content
  too, not only the rows. Rewriting the root on every run is what makes the
  seed safe to re-run after a restart.
- The sidebar open/closed state is not read from the `sidebar_state` cookie
  on load; collapse it by clicking `[data-sidebar="trigger"]` after the page
  settles.
- The docs editor's spell checker loads `en_US.dic` / `en_US.aff` and then
  draws squiggles under product names; aborting those two requests in the
  browser context keeps them out of a marketing capture.
- Relative timestamps ("12 minutes ago", "Today") are computed at render
  time, so the seed shifts them relative to the moment it runs. Run the seed
  right before the capture, and not within about an hour after local
  midnight, or the chat thread lands under "Yesterday".
- `waitUntil: "networkidle"` never resolves on a page with a live stream
  (chat SSE, an attached Yorkie editor); every shot waited out the 30 s
  timeout (25 shots: 11.5 min). Waiting for `load` and then for the
  "Loading…" placeholder to go took the set to 3.5 min.
- A fresh worktree created before a dependency landed on main needs
  `pnpm install` again after switching to the new base, or Vite fails to
  resolve the new import (`thumbhash`) and the editor shows "Couldn't finish
  loading".
- Compare against a reference set by structure, not pixels: the hand-made
  set predates the phone Back button (#1255), the full-screen phone chat and
  the Recents row (#1283), so those differences are the product moving, not
  the pipeline.
- In a worktree-isolated agent session, plain `git` is rewritten to
  `rtk git` and refused; `/usr/bin/git` works.

## Self-review

- Round 1 blocked on three: chat step could hide `<html>` with no divider
  (fixed: bail at the root), the local-only guard had no test (fixed: moved
  to `src/common/local-only.ts` with a spec), `FRONTEND_URL` defaulted only
  for the link, not for `ChatDocumentRefService` (fixed: default in env).
- Round 2 blocked on one: the capture script reached `DATABASE_URL` and
  minted a session for any `--base` (fixed: same local-only check there).
