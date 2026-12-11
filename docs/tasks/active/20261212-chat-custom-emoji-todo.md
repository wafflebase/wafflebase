# Chat custom emoji — todo

Design: [chat-custom-emoji.md](../../design/chat-custom-emoji.md)

## Foundation (lead)
- [x] core `emoji`: custom key helpers, `CUSTOM_EMOJI_NAME`, `emojiCode`/`emojiFromCode` pass-through
- [x] frontend `api/chat-emoji.ts`, `chatKeys.customEmoji`, `use-custom-emoji.ts`, `emoji-glyph.tsx`

## Backend (agent)
- [x] `WorkspaceEmoji` model + migration
- [x] `ChatEmojiService` / `ChatEmojiController` (list, upload, delete) + specs
- [x] reaction pipe + `add` accept workspace custom keys + specs
- [x] `emj` bus kind → hub routing → SSE `emoji` + specs

## Frontend: reactions, picker, settings (agent)
- [x] glyph sites use `EmojiGlyph`; labels/tooltips name `:name:`
- [x] recents/quick reactions drop foreign custom keys
- [x] picker Workspace section + Add emoji; reaction vs insert mode
- [x] upload dialog + settings Emoji section
- [x] stream `emoji` event invalidates the list

## Core markdown, body, composer (agent)
- [x] chat-markdown `emoji` inline + `inlineText` + `jumbomojiCount` predicate + tests
- [x] message-body renders custom image / literal fallback + tests
- [x] `:` autocomplete custom items + tests

## Finish
- [x] verify:fast, backend lint, frontend typecheck on touched files
- [x] local review round (`spec-to-pr.mjs review`)
- [ ] verify:self
- [ ] handoff draft PR

## Review

- Built by three parallel agents over a lead-written contract (core key
  helpers, API client, list hook, `EmojiGlyph`): backend, reactions/picker/
  settings UI, and chat-markdown `:name:` + autocomplete. File ownership was
  disjoint except one call in `message-item.tsx`; the lead committed.
- Verified in the real app (local dev): upload via API (201 / 409 dup /
  400 standard shortcode), `:waff` autocomplete → inline image, picker
  Workspace section → custom reaction chip and quick reaction, settings
  Emoji list, in-page delete → reactions and recents gone, body keeps
  `:waffle-test:` as text.
- Local review: round 1 found the generic image DELETE bypass, no
  dimension cap (decompression bomb) and no heal for a missed `emj`; round
  2 the untested API client; round 3 the never-opened lazy dialog. All
  fixed; round 4 is past the bound.
