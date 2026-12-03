# Report and Block — Lessons

Paired with [20261203-report-and-block-todo.md](20261203-report-and-block-todo.md).

- Chat enforcement that another module owns (blocks) belongs in plain
  Prisma functions (`src/moderation/user-blocks.ts`), not a service: chat
  then needs no import of the moderation module, which imports chat for
  the reported message, and no module cycle forms.
- Adding a query to `ChatMessageService.toDtos` breaks every hand-rolled
  Prisma mock that reads messages (`userBlock`, `contentReport` must be
  stubbed). The spec's `chatChannelMember.findMany` mock serves several
  callers; key the stub on the `where` shape, not on call order.
- Postgres collation does not order `content_report_queued` before
  `content_reported` the way code points do. Sort in the test, not with
  `orderBy`, when asserting on string order.
- `prisma migrate dev` names the folder by the current clock; rename it
  to the repo's `YYYYMMDDhhmmss` sequence and update `_prisma_migrations`
  in the scratch database so the next `migrate dev` does not see drift.
