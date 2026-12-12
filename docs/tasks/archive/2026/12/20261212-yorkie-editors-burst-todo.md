# Bound the Yorkie editor-avatar query on document lists

Incident: yorkie-team/second-brain
`00_log/incidents/2026/2026-12-12-yorkie-getdocument-slow-burst.md`.

## Problem

Every document list asks Yorkie admin `GetDocuments` for the presences of
**every** document it returns, in one request. Yorkie fans that out into one
cluster `GetDocument` (plus a document rebuild) per key, unbounded. On a
~330-document workspace the call always outlives the 800 ms timeout, so the
avatars are dropped and Yorkie's work is thrown away.

- `GET /api/v1/workspaces/:id/documents` (API key / CLI) — an external `node`
  poller hits it at :00/:15/:30, each call producing a 400-RPC burst. API
  clients never render avatars.
- Web `attachMeta` (list, search, trash, legacy `/documents`) — the same
  unbounded batch, and the web list polls every 5 s. Backend logs show the web
  list on a large workspace timing out outside the bursts too.

## Plan

- [x] A — api/v1 list: editors become opt-in (`?include=editors`); default
  response skips Yorkie entirely. Spec + API docs.
- [x] B — `YorkieAdminService`: send only keys of types that attach a Yorkie
  document, and cap the keys per call (callers pass recency order, so the
  cap keeps the most recently touched documents). Spec.
- [x] Design note in `docs/design/documents-last-modified.md` (read path).
- [x] `pnpm verify:fast`, backend lint on touched files, backend tests.
- [x] /self-review, PR.

## Review

Two implementers ran in parallel on disjoint files (A: v1 controller + API
docs, B: `YorkieAdminService` + `yorkie-doc-key` + design doc), then one
independent reviewer read the combined diff.

- v1 list: no Yorkie call unless `?include=editors` (comma list or repeated
  param); rows now come most recently updated first.
- `getSummaries`: drops `image-`/`file-` keys (nothing attaches them), keeps
  the first `MAX_SUMMARY_KEYS` = 50, one request, never chunked.
- Review round: v1 rows were unordered, so the cap picked an arbitrary 50 —
  fixed with `orderBy`; documented the cap; corrected "callers pass recency"
  wording (search is by match, trash by trash time).
- Verified: backend jest (src/yorkie, document controller, src/api/v1) 51
  suites / 1068 tests pass; `tsc --noEmit` clean; eslint error counts on
  touched files equal `main`'s; `pnpm verify:fast` passed.
- Not done here (Yorkie side, tracked in the incident): bound
  `GetDocumentSummaries` concurrency, avoid full rebuild for presence only.
- PR round 1 (#1275 panel + CodeRabbit):
  - Removed a stray `docs/tasks/README.md` row that `pnpm tasks:index`
    generated from untracked local task files (dead links, failed
    `verify:doc-links`).
  - CI: a backend-only change is `heavy` but filters the sheets/docs/cli
    lanes, so "Collect coverage (sheets)" ran without `@wafflebase/core`
    built. Added a dependency build step before the coverage steps.
  - `include` ignores non-string values; v1 order gains an `id` tiebreaker;
    `isAttachedYorkieDocKey` is now typed against the prefix table; docs
    state the cap precisely; stronger HTTP and response-mapping tests.
- PR round 2: panel 0 blocking; CI green (25 pass). Tightened the one
  vacuous assertion it flagged. Remaining suggestions are recorded on the PR
  as non-blocking (web-list tiebreaker, share-link `@Query('token')`
  hardening — pre-existing, out of scope).
