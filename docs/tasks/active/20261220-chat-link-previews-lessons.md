# Chat link previews and inline images — lessons

- Parallel agents in one working tree need disjoint file ownership and a
  contract (DTOs + stub files) committed before dispatch; shared files get
  one owner.
- Self-review round 1: blocked on design-fit (image-sniff.ts duplicated
  `@wafflebase/core/image-size`, missing its EXIF orientation) and
  test-adequacy (kill-switch test vacuous; new Prisma queries only hit a
  hand-written fake). All fixed: reuse core reader, seeded the kill-switch
  test, added a DB e2e. Lesson: before an agent writes a parser, grep core
  for an existing subpath; tell agents to name the reuse they checked.
- The pre-commit full frontend run flaked twice on `loader.test.tsx`
  (two-rAF race with the launch overlay under load); it passes alone and
  passed on retry. Unrelated to this branch.
- Impeccable harden (chat attachments): a preview image that fails to load
  left an empty grey box (an image-kind one an empty button), and titles
  were unclamped. Fixed: hide on error / fall back to a link, clamp title
  to 2 lines.
- The local dev `wafflebase` DB was found wiped mid-session (User,
  Workspace, ChatMessage, Document rows deleted; the branch's own
  `LinkPreview` rows untouched). The unfurl e2e deletes `LinkPreview`
  itself, so its zero delete count there points at another suite's
  `clearDatabase` (other checkouts share this Postgres). Lesson: an e2e
  that wipes tables needs a guard refusing any DATABASE_URL whose name is
  not a scratch name; ask before running DB suites on a shared Postgres.
- A stopped agent can leave a mutation-test edit behind: diff every file it
  touched after a TaskStop.
- Self-review round 2: blocked on correctness (an image-upload failure on
  refetch overwrote a good card and deleted its image) and security
  (`WAFFLEBASE_CHAT_UNFURL_ALLOWED_CIDRS` copied the webhook knob, but a
  preview reads the page back — a read-SSRF). Fixed: upload failure takes
  the transient-failure path; the CIDR knob is gone. Lesson: a knob safe
  for a blind outbound POST is not safe for a fetch whose response is shown.
- Self-review round 3: clean (no blocking findings). Of its non-blocking
  findings, fixed before the PR: `nosniff` on `GET /images/:id`, the real
  host on every card, the `upload` argument slot, `onError` narrowing, the
  thread panel's bottom-pin, and two doc nits. The rest are Known
  limitations in the PR body.
- The `loader.test.tsx` "flake" that blocked three pushes had a cause:
  `leave()` clears the launch classes from a 300 ms timer that
  `vi.resetModules` does not cancel, so it fired inside the next test after
  its setUp. Lesson: a test that "passes alone, fails in the suite" is
  usually state leaking between tests, not load; find the leak before
  calling it a flake.
- `git push` from a background shell died with SIGPIPE after a ~10-minute
  pre-push hook: git opens the SSH connection before the hook runs, and it
  idled out. `GIT_SSH_COMMAND="ssh -o ServerAliveInterval=20"` keeps it up.
