# Folder Drop Upload — Lessons

Paired with [`20261223-folder-drop-upload-todo.md`](20261223-folder-drop-upload-todo.md).

## Decisions

- **Keep the tree, don't flatten.** A dropped folder becomes a folder; that
  is what Drive does and what users expect.
- **Read entries synchronously in `drop`.** `DataTransferItemList` is
  emptied once the event handler returns, so `webkitGetAsEntry()` must run
  before any `await`.
- **Count folders against the drop budget and stop the walk there.** A
  file-only cap checked after the walk lets a huge or cyclic (symlinked) tree
  hang the tab before it is refused.
- **Folder creates need the queue's 429 backoff.** They share the API's
  global rate-limit bucket with the uploads the same drop starts.

## Self-review rounds

- Round 1: blocked on correctness (unreadable files dropped silently),
  security (no walk bound before the cap), blast-radius (429 abandons a
  subtree). Fixed all three: `unreadable` count + toast, a 500-entry budget
  that counts folders and stops the walk, 429 retry with Retry-After. Also
  fixed minors: `.catch` on the drop chain, a multi-folder failure toast,
  hidden files dropped by name now kept, design doc updated.
- Round 2: correctness, security (rebuttal on symlink reach accepted: the
  walk is budget-bounded and a user's own drop crosses no trust boundary)
  and the rest cleared; blast-radius blocked on the fallback's
  directory-pseudo-file heuristic discarding real extensionless files.
  Removed the heuristic: a stray pseudo-file now fails visibly in the queue.
- Impeccable `clarify` on the new toasts: no edits needed; copy follows the
  list's "Couldn't …" voice, states what was left out, en/ko aligned.
- Round 3 (last): blocked on correctness, one folder's listing was not
  bounded by the budget (an endless folder would be enumerated in full).
  Fixed: `readAllEntries` stops once the remaining budget is spent; test
  with a never-ending reader asserts listing stops at 500. Loop ended at
  the 3-round bound with this fix applied and verify:fast green; no fourth
  round was run.
- **Bound every loop the walk runs, not just the outer one.** Round 1 fixed
  the per-entry budget but left directory listing open; the budget must
  reach each place that pulls from the filesystem.
