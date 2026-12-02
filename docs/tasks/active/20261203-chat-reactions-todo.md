# Chat reactions (R1 + R2) — Todo

Design: [chat-reactions.md](../../design/chat-reactions.md). Branch
`chat-impl/reactions`. R3 (`:shortcode:` autocomplete) and R4 (`/api/v1`,
CLI) are deferred to the integrator.

## R1 — Reactions

- [ ] `@wafflebase/core/emoji`: key, index, code <-> emoji (+ tests)
- [ ] `emojibase-data` pinned exactly in backend + frontend (+ equality test)
- [ ] Prisma `ChatMessageReaction`, `ChatEmojiRecent`; migration
      `20261203010000_chat_reactions`
- [ ] `ChatReactionService`: add / remove / summary / who / recents
- [ ] Batched `toDtos(rows, viewerId)` on every read path; `edit` too
- [ ] `remove` clears reactions in its transaction
- [ ] `rct` bus kind, `reaction` SSE event, hub routing
- [ ] Routes: PUT/DELETE/GET reactions, GET who, GET `/chat/emoji/recent`;
      throttles; archived 409; `ParseEmojiCodePipe`
- [ ] Backend unit + e2e tests (scratch DB)
- [ ] Frontend: types, API, cache helpers, `refreshReactions`,
      `useToggleReaction`, chip row, tooltip, who-reacted, quick reactions
      (hover bar + touch sheet), `readOnly` on `LineHost`

## R2 — Picker

- [ ] Spike `frimousse` on self-hosted `emojibase-data`
- [ ] Lazy `emoji-picker.tsx`, recents row, skin tone in localStorage
- [ ] Add reaction on bar, chip row, sheet; phone bottom sheet
- [ ] Keys: R on a focused row, Mod+Shift+\ from the composer
- [ ] Chunk budget bump with a measured reason

## Verify

- [ ] `pnpm verify:fast`, `pnpm frontend build`, `pnpm backend build`
- [ ] Backend e2e on a scratch DB

## Review

(filled at the end)
