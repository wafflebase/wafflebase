# Chat reactions (R1 + R2) — Todo

Design: [chat-reactions.md](../../design/chat-reactions.md). Branch
`chat-impl/reactions`. R3 (`:shortcode:` autocomplete) and R4 (`/api/v1`,
CLI) are deferred to the integrator.

## R1 — Reactions

- [x] `@wafflebase/core/emoji`: key, index, code <-> emoji (+ tests)
- [x] `emojibase-data` pinned exactly in backend + frontend (+ equality test)
- [x] Prisma `ChatMessageReaction`, `ChatEmojiRecent`; migration
      `20261203010000_chat_reactions`
- [x] `ChatReactionService`: add / remove / summary / who / recents
- [x] Batched `toDtos(rows, viewerId)` on every read path; `edit` too
- [x] `remove` clears reactions in its transaction
- [x] `rct` bus kind, `reaction` SSE event, hub routing
- [x] Routes: PUT/DELETE/GET reactions, GET who, GET `/chat/emoji/recent`;
      throttles; archived 409; `ParseEmojiCodePipe`
- [x] Backend unit + e2e tests (scratch DB)
- [x] Frontend: types, API, cache helpers, `refreshReactions`,
      `useToggleReaction`, chip row, tooltip, who-reacted, quick reactions
      (hover bar + touch sheet), `readOnly` on `LineHost`

## R2 — Picker

- [x] Spike `frimousse` on self-hosted `emojibase-data`
- [x] Lazy `emoji-picker.tsx`, recents row, skin tone in localStorage
- [x] Add reaction on bar, chip row, sheet; phone bottom sheet
- [x] Keys: R on a focused row, Mod+Shift+\ from the composer
- [x] Chunk budget bump with a measured reason

## Verify

- [x] `pnpm verify:fast` (pre-commit), `pnpm frontend build`,
      `pnpm backend build`, `verify-frontend-chunks`
- [x] Backend e2e on a scratch DB (`wb_reactions_scratch`)
- [~] Browser lane (light/dark chips and picker, 393×659 Before → After) —
      left to the integrated PR

## Review

- Design deviations are recorded in the doc's *R1/R2 as built*.
- Not done here: the browser lane and screen-reader passes on the picker,
  `tasks/README.md` index (regenerate once after the chat branches merge,
  to avoid index conflicts between them).

## Archived

2026-12-04: the work shipped; the follow-ups left open are marked `[~]` (deferred) and not tracked further here.
