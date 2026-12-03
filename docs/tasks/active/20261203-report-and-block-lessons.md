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
- A policy page must promise only what the code can do. Check for an
  admin path before writing "suspend" or "remove": there was none for
  accounts or comments, so the Terms reserve the right to end access and
  route comment reports to workspace owners.
- Two writes that must agree (close the report, delete the message) belong
  in one transaction, or the irreversible one goes first and closes the
  other inside its own transaction.
- A route-param lookup (`useParams().id`) misses every surface on another
  route; `/shared/:token` needed the document id provided by context.
- Pushing behind a 6-minute pre-push hook: GitHub drops the idle SSH
  connection. Set `GIT_SSH_COMMAND="ssh -o ServerAliveInterval=30"` and
  confirm with `git ls-remote`.
