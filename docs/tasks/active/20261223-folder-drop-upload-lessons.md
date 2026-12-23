# Folder Drop Upload — Lessons

Paired with [`20261223-folder-drop-upload-todo.md`](20261223-folder-drop-upload-todo.md).

## Decisions

- **Keep the tree, don't flatten.** A dropped folder becomes a folder; that
  is what Drive does and what users expect.
- **Read entries synchronously in `drop`.** `DataTransferItemList` is
  emptied once the event handler returns, so `webkitGetAsEntry()` must run
  before any `await`.
