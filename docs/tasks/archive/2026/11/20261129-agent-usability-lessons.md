# Agent usability pass — lessons

- **A memo over polled data needs the poll's clock, not only its data.**
  React Query keeps the same object when a refetch returns equal JSON, so a
  `useMemo` keyed on `data` never re-ran and a stopped host stayed
  *Listening*. Status that decays with time keys on `dataUpdatedAt` too.
- **When a consent model changes, re-read every sentence that describes
  it.** Making pairing the listen approval left the dialog telling users to
  "approve the first request" — a prompt that no longer appears. Grep the UI
  copy, skill text and docs for the old step whenever the guard changes.
- **Check the composer is empty before typing into it in a browser check.**
  Drafts persist per channel; typing on top of one and pressing Enter sent a
  stray message to a real channel.

## Self-review

- Round 1 — blocked on: Connect wedged after one failed mint (fixed:
  per-bot `failedFor`, an error view, test); pairing polling untested
  (fixed: `connectPollMs` extracted and unit-tested); `--version` /
  `agent list` auto-allow skipped the shell-state check (fixed: reverted;
  the listen skill runs no preflight instead); pairing consent ignores env
  redirects (disputed: main's `agent next` consent has the same
  flags-only predicate, guard-lib.mjs:945 on main).
- Round 2 — blocked on: a late mint showed one bot's code under another
  (fixed: drop answers for a bot the dialog left, test proven red first);
  the pairing→`agent next` carry had a window for a PATH/alias change
  (fixed: the carry reaches only the very next command; any other Bash
  call or file edit drops it, 3 tests); env redirect via pre-exported
  WAFFLEBASE_* (rebuttal upheld by the panel — deferred as a known
  limitation shared with main's `agent next` consent, noted in
  claude-plugin.md and the PR body).
- Round 3 (the bound) — blocked on: status read the bot-level
  `lastSeenAt`, so Disconnect left a bot *Listening* (fixed: status from
  live hosts only, test); *Message* bypassed `useOpenDm`'s channel-list
  invalidation (fixed); the pairing→`agent next` consent carry, raised by
  security in every round in a new form (tools outside the hook's
  matchers, an unsigned pending file, env) — dropped: the guard is back to
  main's, and the skill's preflight removal alone takes a fresh code
  from three prompts to two. Loop stopped at its bound; a human reviews.
- **A capability the guard grants must be checkable where it is spent.**
  Three rounds patched the carry and each found a new hole, because a hook
  only sees its own matchers. Reach for a design the guard can verify in
  one call (e.g. one CLI verb that pairs and listens) instead.

## PR review (CodeRabbit, #1219)

- 14 findings over three passes, 13 fixed and 1 disputed (and withdrawn).
  The real one the self-review missed: `agent next --wait` authenticates
  once, so a host parked on a long wait read *Offline* after a minute; the
  long poll now refreshes its key's `lastUsedAt`.
- **Guard async callbacks by session, not by id.** A dialog reopened for the
  same bot passed an id check; a counter bumped on every opening does not.
