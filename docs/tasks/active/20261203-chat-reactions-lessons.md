# Chat reactions — Lessons

Paired with [20261203-chat-reactions-todo.md](20261203-chat-reactions-todo.md).

- **`prisma format` rewrites the whole schema.** It realigned every column
  of `User`, a diff that would conflict with every sibling branch. Rule:
  insert models with a script and run `prisma validate`, never `format`, on
  a shared schema.
- **A bound parameter in a Postgres array slice is a bigint.** `[1:${n}]`
  in a Prisma tagged template is refused as a subscript; write the literal
  and keep the constant beside it in a comment.
- **A new hook in a shared component breaks every test that renders it
  bare.** `MessageLine` started reading React Query, so the existing
  `message-item` tests needed a `QueryClientProvider` wrapper; check the
  existing render helpers before adding a query to a shared leaf.
- **Under parallel agents, unrelated timing tests flake in the pre-commit
  gate** (`notes` code-block band, `docs` large-paste indicator). Re-run the
  package alone to confirm, then retry the commit; never bypass the hook.
- **A source-scanning test must not depend on quote style.** The repo's
  prettier writes single quotes where some files use double; match
  `['"]`.
