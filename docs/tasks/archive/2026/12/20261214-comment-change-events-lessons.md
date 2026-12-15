# Comment notifications through Yorkie change events — Lessons

Paired with [20261214-comment-change-events-todo.md](20261214-comment-change-events-todo.md).

- `doc.update(updater, { events })` takes the events before the updater runs,
  so the plan has to exist before the write. Every comment store already
  minted its ids up front; only the sheets `addReply` built its reply inside
  the updater and had to move that out.
- Falling back on "the updater never ran" rather than on error codes is the
  safe test: a refusal before the updater leaves the document untouched, so a
  plain retry cannot double-write, while an updater error would fail the same
  way without events.
- An unattached local `Document` refuses events with `ErrNotAttached` before
  the updater, which makes it a free stand-in for the refused path in tests.
- A fresh worktree's `pnpm --filter "@wafflebase/frontend^..." build` fails
  in `@wafflebase/notes`' declaration emit (TS2742 on `noteMarkdownTags`);
  its Vite bundle is built, which is all the frontend tests need. Use
  `--no-bail` so the packages after it still build.
