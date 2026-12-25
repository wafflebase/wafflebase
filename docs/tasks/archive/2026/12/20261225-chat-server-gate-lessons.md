# Enforce the workspace chat setting on the server — lessons

- Chat already funnelled through two lookups, so the gate is two lines. The
  work was finding who borrows them without being chat: comment reports and
  the share extension's folder list use the same membership check.
- An error's shape decides what a client does. The CLI maps a bare 403 to
  `AUTH_ERROR`, and the listen skill reads that as "the bot was deleted", so
  the refusal needs its own code in the envelope the CLI forwards.
- The iOS share sheet loads channels and folders in one `try await`; a refusal
  on one hides both. Installed apps cannot be fixed, so the list is empty.
- The route sweep reads the app's router, so a new chat route fails the suite
  until it is listed and proven to refuse.

## Self-review

- Panel round 1 did not run: every lens ended in `NO_RESPONSE` because the
  cloud container has no Claude Code login the panel can use. That is not a
  clean round.
- `/code-review` (medium, separate context) instead: two findings.
  - A reply refused after the work was done left the task claimed, to be
    re-queued and repeated once chat is back → the listen skill now completes
    it.
  - A `clientId` retry of a send that landed before chat went off gets 403
    rather than the earlier message → deferred: it needs a lost response and
    the switch at once, and answering it would read chat past the gate.

## Review

- A check read once and acted on later is not a guarantee. The notification
  filter and the share sheet's two lookups both left a window in which an
  owner could turn chat off: one lookup now covers the sheet, and the docs
  state the notification boundary instead of promising silence.
