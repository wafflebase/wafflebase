# Chat Slack-gap polish — Lessons

Paired with [20261203-chat-slack-polish-todo.md](20261203-chat-slack-polish-todo.md).

- **Researchers over-claim gaps that are documented decisions.** 5 of 35
  P0/P1 items were refuted or narrowed by a skeptic pass that grepped
  docs/design/chat*.md, not just code. Rule: a gap list is not a plan until
  every item was checked against the design docs' non-goals and decisions.
- **Browser audits leave data behind.** The usability agent created a scratch
  channel in the dev workspace; tell audit agents to archive what they create.
- **A flat list cannot carry Slack's sticky day pill.** `position: sticky`
  is bounded by the parent, so per-day `li`s in one `ol` would all stick for
  the rest of the log and stack, wider labels peeking out. Rather than nest
  the log by day (B is changing its list semantics), one floating chip reads
  the last divider above the scroller's top on scroll.
- **An auto-loader needs a stop on failure.** An IntersectionObserver that is
  re-created after each page fires at once while the top is near; after a
  failed read that is a toast per render. Gate it on "last read failed"
  until the button succeeds.
- **Hide rows where the log's ids come from, not in the grouping.** The plan
  said to drop bare tombstones in `groupMessages`, but the roving ids, the
  unread divider and link landing all read `display`; filtering only the
  groups leaves ids naming rows that are never drawn (arrow keys stall, the
  divider vanishes). Filter the list every consumer reads (B).
