# Folder Drop Upload — Todo

Paired with [`20261223-folder-drop-upload-lessons.md`](20261223-folder-drop-upload-lessons.md).

## Goal

Dropping a folder from the OS onto the documents list uploads everything in
it and recreates its folder tree under the folder being viewed
(Google-Drive-style). Today a dropped folder arrives as a bogus zero-byte
`File` in `dataTransfer.files` and fails in the upload queue.

## Design (approach A: keep the structure)

- `use-window-file-drop.ts` grabs `webkitGetAsEntry()` for every item
  synchronously in the `drop` handler (the list is cleared after the event
  returns), then walks the entries asynchronously.
- `read-dropped-items.ts` turns the entries into a `DroppedItems` tree
  (`dropped-tree.ts`): loose files plus `DroppedFolder { name, files,
  folders }`. `readEntries` is called until it returns an empty batch
  (Chrome caps a batch at 100). Hidden entries (`.DS_Store`, `.git/`, any
  name starting with `.`) inside a folder are skipped; anything dropped by
  name is kept. Browsers without entries fall back to `dataTransfer.files`
  as is.
- `upload-folder-tree.ts` creates folders top-down (parent before child,
  siblings in parallel), then enqueues each folder's files with that
  folder's id. A folder whose create fails skips its subtree and is
  reported; the rest continues.
- Over `MAX_DROP_ENTRIES` (500) files and folders in one drop: refuse the
  whole drop with a toast before creating anything. The walk spends this
  budget as it reads, so it also bounds huge folders and symlink cycles.
- Folder creates retry 429s with the upload queue's backoff.
- Same-named folder at the target: create a new one alongside (no merge),
  as Drive does.

Non-goals: an "Upload folder…" picker (`webkitdirectory`), resumable
folder uploads, merging into existing folders.

## Items

- [x] Shared types `dropped-tree.ts`
- [x] `read-dropped-items.ts` + tests (agent A)
- [x] `upload-folder-tree.ts` + tests (agent B)
- [x] Wire hook + `document-list.tsx`, messages (en/ko), hook tests
- [x] `pnpm verify:fast`
- [x] Browser smoke: drop a nested folder in Chrome
- [x] `/self-review`, PR

## Review

- Built with two parallel agents (`read-dropped-items`, `upload-folder-tree`)
  against a shared `dropped-tree.ts` contract; wiring done in the main
  session. One integration bug surfaced on join: the hook's local `onDrop`
  listener shadowed its callback parameter (caught by tsc).
- Browser smoke (side ports :3001/:5180, synthetic drop with fake entries):
  nested tree recreated, CSV imported into the right folder, `.DS_Store`
  skipped, loose file at root, empty folder created, 501-file drop refused
  with the toast. Test data cleaned up afterwards.
- Self-review: 3 rounds (bound). R1 3 blockers, R2 1, R3 1, all fixed; one
  rebuttal (symlink reach) accepted. Impeccable `clarify`: no edits.
- verify:fast green; `docs` and `notes` suites each flaked once under the
  parallel gate (pass alone, untouched by this branch).
