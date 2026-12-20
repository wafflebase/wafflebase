# Agent authoring tools (MCP)

Agents (Claude, ChatGPT, Codex) are becoming the main way documents get
created, but through MCP an agent can only make an empty document and fill it
with text and values. Most of what a finished document needs already exists
in `/api/v1`; this task exposes it as MCP tools and makes agent edits visible.

Plan source: the 2026-12-20 agent-first plan (homepage/docs direction).

## Plan

- [x] A. Create, templates, links: `create_document` returns the web URL and
      takes a folder; tools to list templates, create from a template, and
      copy a document (v1 route for templates if missing).
- [x] B. Comments: list threads, reply, resolve/reopen over v1 comments.
- [x] C. Sheets: range styles and number formats, column widths, tabs,
      charts, conditional formats, insert image — over existing v1 routes.
- [x] D. Slides: list layouts, add text/shape/image elements, duplicate and
      move slides, speaker notes — over existing v1 routes.
- [x] E. Attribution: record the OAuth client ("via Claude") on writes made
      through MCP/OAuth — revision meta, comments, chat, webhook writer — and
      show it in version history.
- [x] Merge the five branches; reconcile `tools.ts` registration and the
      exact tool list in `tools.spec.ts`.
- [x] Docs: `docs/design/remote-mcp.md` tool table and
      `packages/documentation/developers/mcp.md` tool reference.
- [x] verify:fast, verify:self, self-review (3 rounds, fixes after round 3
      for human review), PR.

## Deferred (too large for this PR)

- Server-side formula recalculation (`recalcPending` stays).
- Revision diff and "changes by agent" summaries.
- Always-on agent identity (bot-member grants for MCP, chat thread replies).
- Images inside docs (the markdown importer lacks image dimensions).

## Review

Five slices built in parallel agent worktrees, merged into
`feat/agent-authoring-tools`; conflicts only in `tools.ts` registration and
the `tools.spec.ts` catalog arrays, resolved as a union. 27 → 47 MCP tools.

- A: `create_document` returns a web `url` (when FRONTEND_URL is set) and
  takes `folder_id`; `copy_document`; new v1 templates routes plus
  `list_templates` / `create_from_template`.
- B: `comments_list` / `comment_reply` / `comment_resolve`. Agents still
  cannot start a thread on docs text (needs live tree positions).
- C: 8 sheets tools (format, dimensions/freeze, tabs, chart, conditional
  format, image). After self-review, the add tools use new atomic append
  routes (POST charts/images/conditional-formats/range-styles) instead of
  read-then-replace; freeze with one axis is still read-then-write.
- D: 6 slides tools + v1 routes for elements, notes, lint; layouts expose the
  slide size.
- E: OAuth client recorded as `via` on API revisions, as `oauth_writers` on
  `content_updated` webhooks; history shows "By you via Claude". Comments and
  chat are not labeled yet (chat needs a migration, comments a cross-package
  author field).

Self-review fixes: atomic sheet append routes; bounded oauth_writers;
range-style compaction with a 10k cap and a linear shadowing pass;
cross-workspace template use blocked on v1; a contract spec checks every
MCP tool's v1 calls against real routes.

Verification: backend jest 247 suites / 5256 tests, a scratch-DB
integration test for the writer upsert, backend tsc, frontend history
tests, MCP→v1 contract spec (58), docs checks and docs build.
