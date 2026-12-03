# Chat Slack-gap polish — Lessons

Paired with [20261203-chat-slack-polish-todo.md](20261203-chat-slack-polish-todo.md).

- **Researchers over-claim gaps that are documented decisions.** 5 of 35
  P0/P1 items were refuted or narrowed by a skeptic pass that grepped
  docs/design/chat*.md, not just code. Rule: a gap list is not a plan until
  every item was checked against the design docs' non-goals and decisions.
- **Browser audits leave data behind.** The usability agent created a scratch
  channel in the dev workspace; tell audit agents to archive what they create.
- **Never run `prettier --write` on a frontend file.** The frontend has no
  Prettier gate and mixes quote styles; one `--write` on channel-list.tsx
  rewrote every line, which would have made the parallel bundles' merge a
  whole-file conflict. Format by hand there; Prettier is the backend's gate.
