# Chat Slack-gap polish — Lessons

Paired with [20261203-chat-slack-polish-todo.md](20261203-chat-slack-polish-todo.md).

- **Researchers over-claim gaps that are documented decisions.** 5 of 35
  P0/P1 items were refuted or narrowed by a skeptic pass that grepped
  docs/design/chat*.md, not just code. Rule: a gap list is not a plan until
  every item was checked against the design docs' non-goals and decisions.
- **Browser audits leave data behind.** The usability agent created a scratch
  channel in the dev workspace; tell audit agents to archive what they create.
- **Declare a trigram index in the schema, not only in SQL.** Prisma 6
  writes `@@index([body(ops: raw("gin_trgm_ops"))], type: Gin)` as exactly
  the `CREATE INDEX … USING GIN ("body" gin_trgm_ops)` a hand-written
  migration has, so `migrate dev` sees no drift; only the `CREATE EXTENSION`
  has to live in the migration SQL alone.
