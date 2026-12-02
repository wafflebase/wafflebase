# Chat gap designs — Todo

Paired with [20261202-chat-gap-designs-lessons.md](20261202-chat-gap-designs-lessons.md).

Design docs (no code) for four gaps found in the Slack-vs-chat survey:
reactions, @channel/@here with presence, deep links past the loaded window,
and Slack-style markdown. Written in parallel, one agent per doc, then
cross-checked for conflicts on shared files and stream events.

## Decisions (from the maintainer, 2026-12-02)

- @here scope: `@channel` plus full presence (online/away dot, typing).
- Markdown: Slack-style typed syntax rendered on display; body stays plain
  text, no storage change.
- Reactions: full Unicode emoji with a searchable picker (lazy-loaded data,
  recents).

## Todo

- [x] `docs/design/chat-reactions.md` — reactions + emoji picker
- [x] `docs/design/chat-presence.md` — presence, typing, `@channel` / `@here`
- [x] `docs/design/chat-message-links.md` — `around` fetch, jump to date
- [x] `docs/design/chat-markdown.md` — Slack-style markdown rendering
- [x] Cross-check: shared files, stream event names, migrations, order
- [x] Update `docs/design/chat.md` non-goals that these docs reverse
- [x] Add the four docs to `docs/design/README.md`
- [x] `pnpm verify:fast`, commit
- [x] Implementation, one worktree agent per doc (maintainer: "implement all
      in one PR with parallel agents", 2026-12-02)
  - [x] presence (P1–P3) — `chat-impl/presence`, fast-forwarded
  - [x] message links (P1–P3) — merged; import conflicts unioned
  - [x] markdown (all but highlighting) — merged; broadcast self-wash moved
        into the render context, `mapOutsideCode` keeps typed broadcasts out
        of code, server `broadcastsIn` reads `chatMentionIds`
  - [x] reactions (R1–R2) — merged; window fetch uses batched `toDtos`,
        `messageCacheKeys` covers the window
  - [x] reactions R3 (`:shortcode:`, ☺ insert button, sent emoji → recents);
        its 277 chunk bump dropped (the icon fold keeps 276)
- [x] Integration e2e on a scratch DB: chat/notification/bots 160/160
- [x] verify:self: chunk cap (icon fold), entropy (package-file refs)
- [x] Browser check (desktop + phone) and phone Before→After pairs
- [x] /self-review, 3 rounds (fixes logged in the lessons file)
- [x] PR #1227 — CI green

## Review

Four docs written in parallel (one agent each), then cross-checked here.

**Seams resolved in the cross-check**

- Mention tokens vs markdown: chat-presence.md asked for mention
  segmentation *before* markdown; chat-markdown.md makes the token an atom
  matched after code spans. The atom approach wins (it also keeps
  ``` `@[kim](7)` ``` in code verbatim); presence's seam section now says so,
  and that server broadcast detection reads `maskChatCode(body)`.
- Migration order fixed: `20261203000000_chat_message_created_at` (links),
  `20261203010000_chat_reactions`, `20261203020000_chat_presence`.
- Bus kinds / SSE events registered in chat.md *Delivery*: `rct`/`reaction`,
  `typ`/`typing`, `prs`/`presence`; links adds none.
- chat.md non-goals (presence/typing, markdown) marked reversed with links.

**Suggested implementation order**

1. Reactions R1 — introduces the batched `toDtos` that the links window
   fetch should reuse. Presence P1 (`@channel` + bell NOTIFY, no schema)
   can run alongside.
2. Links P1 (`context` route, deploy backend first), then P2 (client).
3. Markdown P1 — must precede reactions R3 (`:shortcode:`) and presence's
   code-masked broadcast detection.
4. Reactions R2 (picker), R3; presence P2 (typing), P3 (presence + `@here`);
   links P3 (jump to date).

Hot files touched by three or more designs: `message-body.tsx`,
`message-item.tsx`, `use-chat-stream.ts`, `chat-cache.ts`,
`chat-message.service.ts`, `chat-bus.ts`/`chat-hub.ts`/`chat.types.ts`.
Land them in the order above and rebase, rather than in parallel PRs.

**Open questions for the maintainer** are listed at the end of each doc.
