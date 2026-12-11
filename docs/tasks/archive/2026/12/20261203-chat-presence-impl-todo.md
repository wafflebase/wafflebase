# Chat presence, typing and broadcast mentions — implementation

Implements [chat-presence.md](../../design/chat-presence.md) P1–P3 on
branch `chat-impl/presence` (merged into `chat-gap-designs` with the three
sibling designs).

- [x] P1 backend: `mayBroadcast`, canonical broadcast tokens, rate limit
  (429 `broadcast_rate_limited` under the channel lock), fan-out with caps,
  dedupe and edit keep/retract, `mentionCount`
- [x] P1 bell bus: `notification` NOTIFY channel + `NotificationBus`
- [x] P2 backend: typing route, `typ` bus kind, `typing` stream event
- [x] P3 backend: `ChatPresence` (UNLOGGED) + `User.presenceAway` migration
  `20261203020000_chat_presence`, advisory-locked transitions, sweeper,
  `prs` kind, `ready { connectionId }`, snapshot and away routes
- [x] Frontend: broadcast autocomplete rows + literal tokenization, confirm
  dialog at ≥ 6, 429 copy, typing signal + line + announcer, presence
  reporter, presence store and marks on DM list / DM header / `@` list /
  members dialog / member picker, Away toggle in the account menu
- [x] Tests: backend unit + DB e2e (`test/chat-presence.e2e-spec.ts`),
  frontend unit (`tests/components/chat/chat-presence.test.tsx`)
- [x] Integrator: run `broadcastsIn` on `maskChatCode(body)` after
  chat-markdown lands. Done in the integration merge (7d92a6e94):
  `broadcastsIn` reads `chatMentionIds`, which skips code.
- [~] Browser lane (two contexts) from § Testing — not written here

## Review

As-built deviations are recorded in chat-presence.md § As built.

## Archived

2026-12-04: the work shipped; the follow-ups left open are marked `[~]` (deferred) and not tracked further here.
