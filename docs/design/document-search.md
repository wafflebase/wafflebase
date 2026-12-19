---
title: document-search
target-version: 0.6.23
---

# Document search

## Summary

Finding a document in a workspace by its title, wherever it lives. Until
now the documents list filtered only the rows it had already loaded — the
current folder's direct children — so a document one folder down could
not be found without knowing where to look (#1221). This design moves
title search to the server, makes the whole workspace the default scope,
and lays out the later phases: a global quick switcher, content
(full-text) search, and semantic search.

## Goals / Non-Goals

Goals (phase 1, this design's shipped part):

- Search every live document in the workspace by title, from any folder.
- Narrow to the current folder and its subfolders with one control.
- Show where each result lives, and why it matched.
- Korean titles search as well as Latin ones (substring, not word-based).

Non-goals for phase 1:

- Searching document content (phase 2).
- Query operators (`type:`, `owner:`), owner/date filters (phase 3).
- Ranking by personal access history (needs a visit log; phase 3).

## Survey

Google Drive, OneDrive/SharePoint, Notion, Dropbox, Confluence, Figma and
Slack all agree on a baseline: the whole workspace is the default scope,
a location filter narrows it (Drive "Location", Notion "In", Slack `in:`),
result rows show the location path and highlight the match, and the empty
query shows recent items. They differ on full-text depth (Figma and Coda
index text inside canvases and tables), typed operators that mirror chips
(Drive, Slack), and learned ranking (Dropbox). Notion and Figma moved to
Elasticsearch/OpenSearch at billions of blocks; Figma found 70% of its
search latency was permission filtering. Wafflebase has no per-document
ACL — any member sees every live document — so the permission filter is
one `workspaceId` predicate, and Postgres is enough at this scale.

## Proposal Details

### API

`GET /workspaces/:workspaceId/documents/search`

| Param | Meaning |
|---|---|
| `q` | Title query, at most 200 characters as sent; blank after trimming is a 400. Required. |
| `folderId` | Optional scope: this folder and every folder under it. |
| `types` | Optional comma list of document types. |
| `limit` | 1–100, default 50. |

Returns `{ documents: DocumentListItem[], hasMore: boolean }`, the same
row shape as the folder list (presence avatars, `canManage`, `folderId`).
Member-gated like the list, but a non-member gets 404 (the list's
`assertMember` answers 403, which confirms a workspace exists), live documents
only (`LIVE_DOCUMENT`), per-user throttled like chat search.

Matching is a case-insensitive substring (`ILIKE '%q%'`, with `%`, `_`
and `\` escaped) served by a `pg_trgm` GIN index on `Document.title`. The
query is matched in both NFC and NFD forms so a macOS-uploaded file name
(NFD) is found by a typed (NFC) query. The trigram index is the same
choice chat search and the template catalog made: Postgres' `tsvector`
configurations do not segment Korean, and substring matching handles
particles ("회의록을" contains "회의록"). Queries under three characters
cannot use a trigram index, but the `workspaceId` predicate already bounds
the scan to one workspace's rows.

Ranking: exact title, then prefix, then any substring; within a tier the
most recently modified first.

The folder scope is a recursive CTE over `Folder.parentId`, bounded to the
workspace, so a `folderId` from another workspace scopes to nothing.

### List UI

Search mode starts when the box is non-empty on a workspace list:

- The query lives in the URL (`?q=`, replace-navigation), so opening a
  result and pressing Back returns to the results. `?in=folder` narrows to
  the current folder.
- Rows: folders whose name matches (filtered client-side from the
  workspace folder list the page already holds) above the server's
  documents. The existing Type menu still applies.
- Each row shows a location line ("Home / Projects / Q3"); clicking it opens
  that folder and leaves search.
- The matched part of the title is emphasised.
- Inside a folder, a scope row offers `Everywhere` / `In “<folder>”`;
  everywhere is the default. A scoped search with no results offers to
  search everywhere.
- The query is debounced (~200 ms) and the previous results stay on screen
  while the next page loads.
- Esc in the box, or its clear button, leaves search and shows the folder
  you were in.

The cross-workspace `/documents` list keeps its local filter.

### Later phases

- **Phase 1b — quick switcher** (docs/design/quick-switcher.md). Mod+K opens a palette app-wide: documents
  (this API), channels and people (the chat switcher's sources), and
  "Search messages". Empty query shows recently modified documents; a
  per-user visit log can replace that later.
- **Phase 2 — content search.** Extract plain text when the debounced
  `WebhookContentPending` queue fires (`serializeText` for docs/slides,
  note markdown, board text, sheet cell values, the PDF text layer once
  OCR P1 lands) into a `DocumentSearchText` table with its own trigram
  index; snippets from the stored text. Behind a `SearchIndex` interface
  so pg_bigm (better for 1–2 character Korean queries) or Meilisearch can
  replace it.
- **Phase 3.** Owner/date filters and matching typed operators, starred
  and visit-based ranking, pgvector hybrid retrieval for "ask the
  workspace".

## Risks and Mitigation

- **Short queries scan the workspace.** One- and two-character queries
  skip the trigram index. Bounded by `workspaceId` and `LIMIT`; revisit
  with pg_bigm if a workspace grows to tens of thousands of documents.
- **Presence lookup per search.** Results reuse the list's Yorkie admin
  call for avatars; it is best-effort and covers at most the first
  `MAX_SUMMARY_KEYS` (50) attachable results (docs/design/documents-last-modified.md).
- **Per-keystroke requests.** Debounced on the client and throttled per
  user on the server.
