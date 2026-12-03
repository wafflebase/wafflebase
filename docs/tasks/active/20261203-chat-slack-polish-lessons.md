# Chat Slack-gap polish — Lessons

Paired with [20261203-chat-slack-polish-todo.md](20261203-chat-slack-polish-todo.md).

- **Researchers over-claim gaps that are documented decisions.** 5 of 35
  P0/P1 items were refuted or narrowed by a skeptic pass that grepped
  docs/design/chat*.md, not just code. Rule: a gap list is not a plan until
  every item was checked against the design docs' non-goals and decisions.
- **Browser audits leave data behind.** The usability agent created a scratch
  channel in the dev workspace; tell audit agents to archive what they create.
- **Hide rows where the log's ids come from, not in the grouping.** The plan
  said to drop bare tombstones in `groupMessages`, but the roving ids, the
  unread divider and link landing all read `display`; filtering only the
  groups leaves ids naming rows that are never drawn (arrow keys stall, the
  divider vanishes). Filter the list every consumer reads (B).
