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
  name starting with `.`) are skipped. Browsers without entries fall back to
  `dataTransfer.files`, dropping directory pseudo-files.
- `upload-folder-tree.ts` creates folders top-down (parent before child,
  siblings in parallel), then enqueues each folder's files with that
  folder's id. A folder whose create fails skips its subtree and is
  reported; the rest continues.
- Over `MAX_FOLDER_DROP_FILES` (500) files in one drop: refuse the whole
  drop with a toast before creating anything.
- Same-named folder at the target: create a new one alongside (no merge),
  as Drive does.

Non-goals: an "Upload folder…" picker (`webkitdirectory`), resumable
folder uploads, merging into existing folders.

## Items

- [ ] Shared types `dropped-tree.ts`
- [ ] `read-dropped-items.ts` + tests (agent A)
- [ ] `upload-folder-tree.ts` + tests (agent B)
- [ ] Wire hook + `document-list.tsx`, messages (en/ko), hook tests
- [ ] `pnpm verify:fast`
- [ ] Browser smoke: drop a nested folder in Chrome
- [ ] `/self-review`, PR

## Review

_(filled in at the end)_
