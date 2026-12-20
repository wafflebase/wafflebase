# Document search — phase 1

**Created**: 2026-12-05

Search in the documents list only matched the current folder's rows
(#1221). Move title search to the server, make the workspace the default
scope, and add a Mod+K quick switcher. Design:
[document-search.md](../../../../design/document-search.md).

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

### 1b — quick switcher (follow-up PR; Mod+K collides with the chat
### switcher and the editors' link shortcut, awaiting a decision)

- [x] Mod+K palette app-wide: documents, plus the chat switcher's
      channels/people/"Search messages" on the chat page (#1323)
- [x] Empty query: recently modified documents (#1323)

### Verify

- [x] Backend spec, frontend unit tests, `pnpm verify:fast`
- [x] Drive it in the browser with nested folders (Korean + Latin
      titles), desktop and 393px phone
- [x] Impeccable detector + audit/polish check on the changed UI
- [x] /self-review, PR

## Review

- Shipped as #1249: server title search (`pg_trgm`, NFC/NFD, folder
  subtree, ranking), list search mode (scope toggle, location line,
  highlight, URL state, IME-safe box), real-DB e2e spec.
- Self-review: 3 rounds (the bound); every blocking finding fixed.
  CodeRabbit: 6 findings, all fixed (workspace-bounded reload, 404 for
  non-members, FIFO echo matching, no cross-session placeholder results,
  raw-length contract).
- Not done: 1b quick switcher, phase 2 content search (design doc).

