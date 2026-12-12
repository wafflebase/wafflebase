---
title: chat-custom-emoji
target-version: 0.7.0
---

<!-- Make sure to append document link in design README.md after creating the document. -->

# Chat Custom Emoji

## Summary

[chat-reactions.md](chat-reactions.md) gave chat the full Unicode set and
named workspace image emoji as its first *Future* item. Unicode cannot
carry a team's own vocabulary: the product's logo, a teammate's face, an
in-joke. This design lets **any workspace member upload an image as a
named emoji** (`:shipit:`) and use it everywhere chat already uses emoji:

- **A `WorkspaceEmoji` row per emoji**, `(workspaceId, name)` unique, its
  image stored through `ImageService` under `{workspaceId}/emoji/` — a
  prefix the generic image routes cannot address, so only the emoji routes
  read or delete it — and served by a member-gated
  `GET /workspaces/:wid/chat/emoji/:id/image`.
- **Reactions store `custom:<id>`**, not `:name:` (amending
  chat-reactions.md § Future): the key survives any later rename, and it is
  unambiguous next to a Unicode sequence. The allowlist gate accepts either
  a known Unicode emoji or a live emoji of the message's workspace.
- **Message bodies stay plain text**: `:name:` is a new inline atom of
  `@wafflebase/core/chat-markdown`, resolved against the workspace's emoji
  at render time; an unknown name renders as the literal text.
- **One list per workspace, refreshed by a new `emj` bus kind** routed to
  every member, so an upload or delete shows up in every open picker
  without a reload.

### Goals

- Upload an emoji (PNG, GIF, WebP; animated GIF/WebP allowed) with a name
  from the workspace settings page and from the picker's **Add emoji**
  entry. Any member may upload; the uploader or the workspace owner may
  delete.
- React with a custom emoji: picker **Workspace** section, recents, the
  hover bar's quick reactions, chips, "who reacted".
- Write `:name:` in a message: composer and edit-box `:` autocomplete
  offers custom names next to Unicode ones; the body renders the image
  inline, and a message of only emoji (≤ 3) goes jumbo like Unicode.
- No main-chunk growth beyond the glyph component; the picker data stays
  lazy.
- Deploy skew degrades to "no custom emoji" (the list query fails, the
  body shows `:name:` text), never to an error.

### Non-Goals

- Renaming an emoji, aliases, or emoji packs. Delete and upload again.
- Slack import of custom emoji.
- Custom emoji outside chat (docs comments, board stamps, document text).
- `/api/v1` + CLI verbs and webhooks for emoji. Bots react with Unicode.
- Server-side resizing. The backend has no image library and this design
  does not add one (see *Risks*).
- Recording `:name:` written in a body into recents: only reactions
  record custom recents.

## Proposal Details

### Data Model (Prisma)

```prisma
/// A workspace's own image emoji, used as `:name:` in chat bodies and as
/// `custom:<id>` reactions. See `docs/design/chat-custom-emoji.md`.
model WorkspaceEmoji {
  id          String    @id @default(uuid())
  workspaceId String
  workspace   Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  /// `^[a-z0-9_-]{2,32}$`, unique in the workspace, never a standard
  /// shortcode (`emojibase-data` iamcal set).
  name        String
  /// Image id under `{workspaceId}/emoji/` (`<uuid>.<ext>`), served by
  /// `GET /workspaces/:wid/chat/emoji/:id/image`.
  imageId     String
  createdById Int?
  createdBy   User?     @relation(fields: [createdById], references: [id], onDelete: SetNull)
  createdAt   DateTime  @default(now())

  @@unique([workspaceId, name])
}
```

Migration `20261212100000_workspace_emoji`. The `ChatMessageReaction.emoji`
and `ChatEmojiRecent.emoji` columns need no change: `custom:<uuid>` is 43
characters and neither column has a check constraint.

### Limits

| Limit | Value | Where |
| --- | --- | --- |
| Name | `^[a-z0-9_-]{2,32}$`, not an iamcal shortcode | `@wafflebase/core/emoji` `CUSTOM_EMOJI_NAME`; server re-checks |
| Types | PNG, GIF, WebP, sniffed from magic bytes (not the multipart MIME) | server |
| Bytes | ≤ 256 KB | client pre-check, server enforce (multer limit 256 KB + 1 → 413) |
| Size | static images downscaled on the client to fit 128×128; animated ones sent as-is | client |
| Dimensions | every declared width and height 1–1024: the PNG IHDR / GIF screen / WebP canvas, and for an extended (`VP8X`) WebP each frame inside it, read by `@wafflebase/core/image-size` (shared with the slides PPTX exporter) | server, 400 |
| Per workspace | 500 | server, 409 past it |
| Uploads | 10 per minute per user | `UserThrottlerGuard` |

### REST

All under `JwtAuthGuard`, membership resolved by
`ChatChannelService.assertWorkspaceMember` (404 for a non-member), in a new
`ChatCustomEmojiController` / `ChatEmojiService` in
`packages/backend/src/chat/chat-emoji*.ts` (`ChatEmojiController` already
serves `/chat/emoji/recent`).

| Verb | Path | Body | Result |
| --- | --- | --- | --- |
| GET | `/workspaces/:wid/chat/emoji` | — | `{ emoji: CustomEmojiDto[] }`, by name |
| POST | `/workspaces/:wid/chat/emoji` | multipart `name`, `file` | `CustomEmojiDto` (201); 400 bad name/type, 413 over 256 KB, 409 name taken or limit |
| GET | `/workspaces/:wid/chat/emoji/:id/image` | — | the image, `Cache-Control: private, max-age=31536000, immutable`; 404 unknown |
| DELETE | `/workspaces/:wid/chat/emoji/:id` | — | 204; 403 unless uploader or owner; 404 unknown |

```ts
type CustomEmojiDto = {
  id: string;            // uuid
  name: string;          // without colons
  url: string;           // /workspaces/:wid/chat/emoji/<id>/image
  createdBy: { id: number; username: string } | null;
  createdAt: string;
};
```

Upload checks the name, type, header dimensions and count, stores the
image through `ImageService.upload` with `keyPrefix = {workspaceId}/emoji`, then inserts the row;
a unique-violation (a racing duplicate) deletes the stored object and
returns 409. Delete runs in one transaction: delete the `WorkspaceEmoji`
row, then `ChatMessageReaction` and `ChatEmojiRecent` rows whose `emoji` is
`custom:<id>`. `ChatReactionService.add` reads the emoji row `FOR SHARE`
inside its own transaction, so an add racing a delete either commits first
and is swept, or waits and gets 400 — no orphan reactions; after commit, delete the
image object (best effort, logged) and announce. Messages whose reactions
changed get no per-message `rct` event: the `emj` event makes clients
refetch, and chips for an unknown custom id are dropped on render.

### Reactions

- `@wafflebase/core/emoji` gains `CUSTOM_EMOJI_PREFIX = "custom:"`,
  `isCustomEmojiKey(s)`, `customEmojiKey(id)`, `customEmojiId(key)`.
  `emojiCode(key)` returns a custom key unchanged (it contains no hex
  ambiguity: `custom:` is not a code point list) and `emojiFromCode`
  returns it unchanged when it matches `^custom:[0-9a-f-]{36}$`.
- `ParseEmojiCodePipe` passes a well-formed custom key through;
  `ChatReactionService.add` checks, inside its transaction, that a
  `WorkspaceEmoji` with that id exists in the message's channel's
  workspace (400 "Unknown emoji" otherwise). `remove`, `list` and `who`
  need no change.
- Recents: the per-user list may hold custom keys from other workspaces;
  the client drops any custom key not in the current workspace's list
  (`quickReactions`, picker recents).

Missing a stream event is healed on reconnect: `ready` invalidates every
workspace's emoji list, as it does channels and threads.

### Stream

New bus kind `{ t: 'emj', w: workspaceId }` → SSE event
`emoji { workspaceId }`. `parsePayload` accepts it before the channel
check; `ChatHub.route` sends it to `workspaceMemberSet(w)` like presence.
The client invalidates `chatKeys.customEmoji(w)`.

### Body syntax

`chat-markdown` gains an inline `{ t: 'emoji', name }` for
`:name:` where `name` matches the custom-name pattern, the opening colon
follows start-of-line, whitespace, `(` or an emphasis marker, and the
closing colon is followed by end, whitespace, punctuation, an emphasis
marker, or another valid `:name:` (row 3a of chat-markdown.md § Inlines). It is
scanned after code spans and mentions, before links, so `10:30:45`, URLs
and code are untouched. `inlineText` returns `:name:`;
`jumbomojiCount(blocks, isKnown?)` counts emoji atoms the predicate
accepts. The renderer looks the name up in the workspace's list and draws
`<img class="custom-emoji" alt=":name:">` (1.375em; jumbo 2.5rem, the
jumbo line box); an
unknown name renders as the text `:name:`. Plain-text surfaces (copy,
bell, API) keep `:name:`.

### Frontend

- `api/chat-emoji.ts`: `fetchCustomEmoji`, `uploadCustomEmoji`,
  `deleteCustomEmoji`; `chatKeys.customEmoji(ws)`.
- `components/chat/use-custom-emoji.ts`: `useCustomEmoji(workspaceId)` →
  `{ list, byId, byName }` (`staleTime: Infinity`, invalidated by the
  stream), plus `peekCustomEmoji(client, ws)` for non-subscribing callers.
- `components/chat/emoji-glyph.tsx`: `<EmojiGlyph emoji workspaceId />`
  renders Unicode text or the custom image; every glyph site in
  `reaction-row.tsx`, `message-reactions.tsx`, `emoji-picker.tsx` and
  `shortcode-listbox.tsx` uses it, and `reactionLabel`/`reactionTooltip`
  name a custom emoji `:name:`.
- Picker: a **Workspace** group (image buttons, filtered by the search
  text against the name) under Recently used, ending with an **Add
  emoji** button that opens the upload dialog. Reaction mode picks
  `custom:<id>`; insert mode inserts `:name: `.
- Autocomplete: custom names join the `:` suggestions (a `custom` item
  kind); picking inserts `:name: `; typing the closing colon of an exact
  custom name leaves the text as is.
- Settings: an **Emoji** section in `workspace-settings.tsx`
  (`#emoji`): grid/table of emoji with name, uploader, date, delete
  (uploader or owner); **Add emoji** dialog with file input, name field
  prefilled from the filename, preview, and the server's error inline.
  The same dialog component is reused from the picker.

### Risks and Mitigation

- **Oversized or huge-dimension images.** No server image library: bytes
  are capped at 256 KB, and the declared canvas is read from the header
  and capped at 1024×1024, so a small file cannot declare a decompression
  bomb that every member's browser decodes. A `VP8X` WebP only declares its
  canvas, and a decoder sizes buffers from the frames inside, so every
  `VP8 ` / `VP8L` / `ANMF` frame is read and bounded too; a `VP8X` with no
  readable frame is refused. Magic-byte sniffing stops
  non-images. A GIF frame larger than its logical screen is not checked;
  browsers clip frames to the screen.
- **Deleting through a side door.** Emoji images sit under
  `{workspaceId}/emoji/`, which `DELETE /api/v1/workspaces/:wid/images/:id`
  (any member, bare `<uuid>.<ext>` ids) cannot reach, so the uploader-or-owner
  rule holds.
- **Name collisions with Unicode shortcodes** would make `:smile:`
  ambiguous; the server rejects iamcal names.
- **Deleted emoji in old bodies** degrade to `:name:` text; reactions and
  recents are removed with the emoji, so chips never point at nothing.
- **Offensive uploads.** Owners can delete any emoji; abuse reporting stays
  on messages (report-and-block.md).
- **Image reads are member-gated by cookie.** Shared/public surfaces never
  render chat, so no public URL is needed.
