# Document search — phase 1

**Created**: 2026-12-05

Search in the documents list only matched the current folder's rows
(#1221). Move title search to the server, make the workspace the default
scope, and add a Mod+K quick switcher. Design:
[document-search.md](../../design/document-search.md).

## Plan

### 1a — list search (#1221)

- [x] Backend: `pg_trgm` GIN index on `Document.title` (migration)
- [x] Backend: `GET /workspaces/:wid/documents/search` (q, folderId
      subtree via recursive CTE, types, limit; ranking; NFC/NFD;
      LIKE escaping; member-gated; throttled) + unit tests
- [x] Frontend API client `searchWorkspaceDocuments`
- [x] List search mode: `?q=` in URL, 200 ms debounce, keep previous
      results, folder name matches client-side, Type filter on top
- [x] Location line per result (click → open folder, leave search)
- [x] Match highlight in titles
- [x] Scope row `Everywhere` / `In “<folder>”` + scoped empty state
- [x] Esc / clear returns to the folder
- [x] Unit tests for the pure helpers (highlight ranges, folder subtree,
      folder name matching)

### 1b — quick switcher

- [ ] Mod+K palette app-wide: documents, plus the chat switcher's
      channels/people/"Search messages" on the chat page
- [ ] Empty query: recently modified documents

### Verify

- [ ] Backend spec, frontend unit tests, `pnpm verify:fast`
- [ ] Drive it in the browser with nested folders (Korean + Latin
      titles), desktop and 393px phone
- [ ] Impeccable detector + audit/polish check on the changed UI
- [ ] /self-review, PR

## Review

