# Chat custom emoji — todo

Design: [chat-custom-emoji.md](../../design/chat-custom-emoji.md)

## Foundation (lead)
- [ ] core `emoji`: custom key helpers, `CUSTOM_EMOJI_NAME`, `emojiCode`/`emojiFromCode` pass-through
- [ ] frontend `api/chat-emoji.ts`, `chatKeys.customEmoji`, `use-custom-emoji.ts`, `emoji-glyph.tsx`

## Backend (agent)
- [ ] `WorkspaceEmoji` model + migration
- [ ] `ChatEmojiService` / `ChatEmojiController` (list, upload, delete) + specs
- [ ] reaction pipe + `add` accept workspace custom keys + specs
- [ ] `emj` bus kind → hub routing → SSE `emoji` + specs

## Frontend: reactions, picker, settings (agent)
- [ ] glyph sites use `EmojiGlyph`; labels/tooltips name `:name:`
- [ ] recents/quick reactions drop foreign custom keys
- [ ] picker Workspace section + Add emoji; reaction vs insert mode
- [ ] upload dialog + settings Emoji section
- [ ] stream `emoji` event invalidates the list

## Core markdown, body, composer (agent)
- [ ] chat-markdown `emoji` inline + `inlineText` + `jumbomojiCount` predicate + tests
- [ ] message-body renders custom image / literal fallback + tests
- [ ] `:` autocomplete custom items + tests

## Finish
- [ ] verify:fast, backend lint, frontend typecheck on touched files
- [ ] local review round (`spec-to-pr.mjs review`)
- [ ] verify:self
- [ ] handoff draft PR

## Review
