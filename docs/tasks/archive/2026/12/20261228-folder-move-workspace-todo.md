# Move a folder to another workspace

"Move to…" offered other workspaces for a folder, then left the folder behind.
Design: [workspace-folders.md](../../design/workspace-folders.md#moving-a-folder-to-another-workspace).

- [x] Backend: `PATCH folders/:id` takes `workspaceId`; refuses the whole move
      when the caller does not manage everything inside
- [x] Trashed documents stay behind; listings and sample keys follow the rules
- [x] Webhooks report the move to both workspaces
- [x] Dialog moves folders and says who will have access
- [x] Bug: a view holding only folders did not know its workspace, so folder
      moves were skipped
- [x] Bug: moving a sample document into a workspace with its own sample was a 500
- [x] User docs, design docs
- [x] Browser check, self review (3 rounds)
- [x] Phone-width Before → After, by keyboard alone
- [x] `pnpm verify:self` (pre-push)
- [x] PR (#1395)

Out of scope: `/api/v1` and the CLI (an API key is bound to one workspace).
