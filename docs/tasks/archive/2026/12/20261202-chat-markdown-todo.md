# Chat markdown — Todo

Paired with [20261202-chat-markdown-lessons.md](20261202-chat-markdown-lessons.md).

Implements [docs/design/chat-markdown.md](../../design/chat-markdown.md)
P1 and P2 (P3 syntax highlighting deferred). Branch `chat-impl/markdown`,
merged later into `chat-gap-designs`.

## Todo

- [x] Core `@wafflebase/core/chat-markdown`: block + inline parser, escapes,
      code spans / fences, quotes, lists, `#` bold lines
- [x] Mention-token grammar moved into core; sheets re-exports it
- [x] `chatLinks`, `maskChatCode`, `chatCodeRanges`, `chatPlainText`,
      `caretInCode`, `caretInOpenFence`, `chatMentionIds`
- [x] Golden, adversarial/performance and property tests in core
- [x] `vite.config.ts` chunk exception for `core/dist/chat-markdown/`
- [x] `MessageBody` renders the AST: root `<div>`, `suffix`, code copy,
      collapse rules, named links with host
- [x] Composer: Enter in an open fence, Mod+Enter, no mention autocomplete or
      tokenizing in code, Mod+B/I/Shift+X/E wrappers, hint; edit box too
- [x] Shortcut sheet "Formatting" section
- [x] Plain-text surfaces: arrival announcement, phone sheet preview, bell
- [x] Server: mention ids, canonicalization, agent tasks, document refs read
      code-masked bodies
- [x] Listen skill wording
- [x] verify:fast, frontend/backend build, backend tests
- [~] Browser-lane visual snapshot of every element (needs Docker baselines)
- [~] P3 syntax highlighting (deferred)

## Review

- Parser is linear by construction (per-line next-occurrence tables, per
  length backtick-run pointers, per-kind delimiter stacks); every
  adversarial body at the cap parses well under the 20 ms bound.
- Server and screen agree on mentions token for token: the AST is the
  single source (`chatMentionIds`), and canonicalization skips code and
  works per line. Deviations are recorded in the design doc's "As built".
- Chunk gate: the parser lands in the lazy chat chunk, not `vendor-app`.

## Archived

2026-12-04: the work shipped; the follow-ups left open are marked `[~]` (deferred) and not tracked further here.
