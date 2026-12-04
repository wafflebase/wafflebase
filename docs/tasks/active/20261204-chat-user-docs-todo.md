# Document workspace chat

**Created**: 2026-12-04

Chat shipped across #1189–#1235 (channels, DMs, threads, document cards,
the editor chat panel, bots, reactions, presence, message links, markdown,
search and triage, report and block), but the documentation site has no
chat page. Only `developers/bots.md` mentions it, and some existing pages
are now stale (for example `developers/webhooks.md` says there are no chat
events). Bring `packages/documentation` and the package READMEs up to what
`main` ships. The unmerged `chat-first-workspace` branch is out of scope.

## Plan

- [x] Inventory the shipped user UI and developer surface from code
- [x] New user pages under `collaborate/` for chat (+ sidebar, README table)
- [x] Update related user pages: concepts, workspaces, comments
      (report/block, bell), phone matrix, troubleshooting, index/landing
- [x] Update developer pages: REST API, CLI, webhooks, bots, plugin,
      self-hosting configuration
- [x] Update package READMEs where they list features/routes/env vars
- [x] `pnpm documentation build` (dead-link check) and `pnpm verify:fast`
- [x] /self-review (2 rounds, clean), then PR

## Review

- Five new pages under `collaborate/`: `chat`, `chat-and-documents`,
  `chat-catch-up`, `chat-reference`, `report-and-block`; added to the
  sidebar and the README table.
- Updated `index`, `start/concepts`, `start/phone` (Chat column and
  section), `start/troubleshooting` (five chat symptoms),
  `collaborate/{comments,workspaces,edit-together}`, `developers/bots`,
  `developers/claude-code-plugin` (listen section), `developers/api/index`
  (no chat API; bot keys), and self-hosting configuration (chat LISTEN and
  APNs vars), deploy (SSE through a proxy), index, and troubleshooting.
- `packages/backend/README.md`: missing chat routes (context, reactions,
  typing, presence), full stream event list, and a Bots section.
- Root `README.md` and `CLAUDE.md` mention chat.
- An independent fact-check against the code found six wrong or
  misleading claims (edit notifications, Unblock from a collapsed message,
  right-panel exclusivity, Reconnecting send behavior, listen stop, Jump to
  latest label); all fixed.
- Verified: `pnpm --filter @wafflebase/documentation build` passes, every
  new in-page anchor exists in the built HTML, `pnpm verify:fast` passes.
- Not changed, flagged instead: webhook `member.*` payloads report a bot
  as `kind: "user"` (`webhook-payload.ts` hardcodes it), so
  `developers/webhooks.md` was left as is until the code is fixed.

