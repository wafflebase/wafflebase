---
title: chat-link-previews
target-version: 0.7.0
---

# Chat Link Previews and Inline Images

## Summary

Chat messages gain two Slack-shaped attachments, both rendered **after** the
body as block attachments (never inline in a paragraph, per
[chat-markdown.md](chat-markdown.md) § message permalinks):

1. **Inline image previews.** An image document shared in a message (the
   paperclip, paste and drop path of `share-file.ts`) shows its `lg`
   thumbnail instead of a title chip. A click opens a lightbox that steps
   through the message's images.
2. **External link previews (unfurl).** The server fetches the Open Graph /
   Twitter / `<title>` metadata of up to three external `http(s)` links in a
   message and stores a card: site name, title, description and an image
   re-hosted on this backend. A link straight to an image unfurls as that
   image. The author can remove a preview.

This amends two non-goals: chat.md "File upload into chat" (messages still
hold no blobs; an image document's card now renders as a picture) and
chat-markdown.md "images" (no `![](url)` syntax is added; images still
arrive through the server, never through client-trusted markup).

### Goals

- A shared screenshot reads at a glance in the channel, at phone width and
  in the 320-px docked panel, with no layout jump when it loads.
- A pasted article, PR or video link shows what it is before anyone clicks.
- The viewer's browser never talks to a third-party host: unfurl images are
  re-hosted, so no IP, User-Agent or tracking pixel leaks.
- Every message path (web, `/api/v1`, CLI, MCP `chat_send_message`, bots,
  share-to-chat) gets previews, because all converge on
  `ChatMessageService.post` / `edit`.
- Self-hosted installs without egress are unaffected: unfurl is opt-in.

### Non-Goals

- **oEmbed / iframe players** (YouTube, Figma embeds). A video link unfurls
  as its OG card and image; playback is a click away.
- **Previews on the `/api/v1` message summary.** API callers keep reading
  the body.
- **Image resizing on the server.** No `sharp`; the re-hosted image is
  capped by size and drawn scaled by the client.
- **Favicons.** One more third-party fetch per link for 16 pixels.
- **Cache eviction.** `LinkPreview` rows are small and never swept; a
  sweep (and the images of rows no message uses) is a follow-up when the
  table's size asks for one.
- **A durable job queue.** Previews are best-effort decoration; see
  [Async fetch](#async-fetch).

## Proposal Details

### Inline images

`ChatDocumentRefDto` gains two optional fields read with the ref, so a
re-uploaded thumbnail shows:

```ts
interface ChatDocumentRefDto {
  documentId: string;
  type: string;
  title: string;
  anchor: ChatDocumentAnchor | null;
  /** The document's thumbnail version (same value the documents list
   *  passes to `thumbnailUrl`); null while it has none. Absent from an
   *  older backend. */
  thumbnailVersion?: string | null;
  /** ThumbHash of the thumbnail: blur placeholder and aspect ratio, so the
   *  box is sized before the image loads. */
  thumbnailHash?: string | null;
}
```

The client renders an `image` ref that has a `thumbnailVersion` as an image
block after the body (`message-images.tsx`), and drops its inline title
chip. An image ref without a thumbnail yet keeps the chip. PDFs keep the
chip (a first page is not what the sharer meant to show).

The block is a `<button>` (so a tap on a touch row opens it rather than
selecting the row). The box takes its aspect ratio from the ThumbHash,
clamped to a max height of 320 px and to the container width. The
conversation re-pins to the bottom when an attachment grows after layout
(`conversation.tsx`).

The lightbox (`components/image-lightbox.tsx`) is the QuickLook dialog shape
(Radix Dialog, ←/→, Esc, phone full screen with safe-area padding), fed a
slim item list (`{id, title, src, fallbackSrc?, openHref?}`) so chat does not need full
`Document` objects. "Open" routes to the document page. Both show the picture
on `PhotoStage`: pinch or double-tap to zoom and drag to pan; unzoomed, a
sideways swipe steps and a downward one closes.

### Link previews

#### Wire shape

```ts
interface ChatUnfurlDto {
  /** The link as written in the body; the card belongs to it. */
  url: string;
  /** `image` when the URL itself is an image. */
  kind: "link" | "image";
  title: string | null;
  description: string | null;
  siteName: string | null;
  /** Re-hosted on this backend (`/images/<id>`), or null. */
  imageUrl: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
}

interface ChatMessageDto {
  /** Ready previews in body order. Absent from an older backend or on an
   *  optimistic send; empty while pending or when none. */
  unfurls?: ChatUnfurlDto[];
}
```

`DELETE /workspaces/:wid/chat/messages/:mid/unfurls?url=<url>` removes one
preview (author only; 404 otherwise, as for any message the caller cannot
edit). It answers 204, announces an `update`, and the dismissal sticks
across edits.

#### Which links

`chatLinks(body)` from `@wafflebase/core/chat-markdown` is the one parser
(so a card never appears for text that renders unlinked). Skipped: links on
this deployment's origin (`FRONTEND_URL`, which already become document
cards or in-app links), non-`http(s)` links, and duplicates. At most
**3** per message, in body order.

#### Fetch

`safeGet` in `common/safe-outbound.ts` is a GET sibling of `safeFetch`: same
URL checks, every resolved address checked, connection pinned to the checked
address, one deadline, a byte cap, and **redirects followed by hand up to 3
hops, each hop re-checked** as a fresh URL. It returns status, final URL,
content type and the body bytes.

- `text/html`: read up to 512 KB and parse it with `htmlparser2`. Use the
  `<head>` metadata; only when the head has no title and no `og:*` /
  `twitter:*` at all, use the `<body>`'s. Next.js App Router streams
  `<title>` and `og:*` into `<body>` for user agents outside its
  `htmlLimitedBots` allowlist, so a head-only parser misses those pages
  (other unfurlers, such as Mastodon and Synapse, read the whole document).
  The body is a whole-section fallback, not a per-key fill-in, because a
  body can hold text the site's users wrote: a site that sets its own card
  keeps exactly that card. From the body, only `<meta>` / `<title>` that
  are children of `<body>` itself, or of a `<div hidden>` child of it,
  count: React emits streamed metadata there, while anything a page renders
  (user-written or not) sits inside its layout elements and so cannot
  outrank the streamed card. `<meta>` and `<title>` inside `<svg>`,
  `<math>` or `<template>` are skipped. We do not borrow an allowlisted crawler token
  (Slackbot, facebookexternalhit) in our User-Agent: that is impersonation,
  and sites can change the list. Within the section, take `og:*`, then
  `twitter:*`, then `<title>` / `<meta name=description>`.
  Text is entity-decoded, whitespace-collapsed and clamped (title 200,
  description 300, site name 100 characters). `og:image` is resolved
  against the final URL and fetched through `safeGet` too.
- `image/png|jpeg|gif|webp`: the link itself is an image (`kind: image`).
- Images are capped at 5 MB, sniffed by magic bytes (never trusted by
  header), measured with `@wafflebase/core/image-size` (EXIF orientation
  applied, so a rotated phone photo reports the size the browser draws) and
  stored with `ImageService.upload` at the bucket root (the
  existing immutable `GET /images/:id` takes only a bare `uuid.ext`), then
  served from there. A refetch that re-hosts under a new id deletes the
  old object.
- A page with no title and no image yields no card.
- The paste/drop path writes a body that is only the picture's URL: the
  client draws no body line then, only the picture (as in Slack).

#### Storage

```prisma
model LinkPreview {           // URL-keyed cache, shared across workspaces
  urlHash     String   @id    // sha256 of the normalized URL
  url         String
  status      String          // pending | ok | none | failed
  kind        String?
  title       String?
  description String?
  siteName    String?
  imageId     String?
  imageWidth  Int?
  imageHeight Int?
  fetchedAt   DateTime
  expiresAt   DateTime        // ok/none: 24 h, failed: 1 h
}

model ChatMessageUnfurl {     // one per (message, link); mirrors ChatDocumentRef
  messageId  String
  urlHash    String
  url        String           // as written in the body
  position   Int
  channelId  String
  dismissed  Boolean @default(false)
  createdAt  DateTime @default(now())
  @@id([messageId, urlHash])
}
```

`pending` is the placeholder `schedule` inserts (skip-duplicates, expired)
so the message row's foreign key has a target before the fetch lands; it
never displays and is always refetched.

The cache is shared because a preview is derived only from a public page
anyone could fetch; a workspace never learns which other workspace posted a
link. Message rows cascade with the message and are deleted in the
soft-delete transaction, like refs.

#### Async fetch

`post` and `edit` call `ChatUnfurlService.schedule(message)` after refs sync,
outside the transaction. `schedule` syncs `ChatMessageUnfurl` rows to the
body's links (adds new, removes gone, keeps dismissed), then hands the links
without a fresh cache row to an in-process queue (concurrency 4, at most one
in flight per host). When a fetch lands it writes `LinkPreview` and, if the
message is still live, calls `ChatBus.notifyUpdate`, so clients refetch it
over the existing `update` event. Links already cached announce nothing
extra: the post response carries them.

A replica restart drops queued fetches; the next edit, or the next post of
the same link, retries. This is the documented trade for not adding a job
table to decorate messages. Failures are logged without the URL and never
fail the post. A fetch that ends `failed` (with its reason) or `none` logs
one line naming only the link's host, so a missing card can be traced. No
hash of the URL is logged either: an unsalted hash would let a log reader
confirm a guessed secret link.

#### Configuration

`WAFFLEBASE_CHAT_UNFURL_ENABLED`: the literal `true` turns unfurl on.
Anything else: no rows written, no outbound requests, and `unfurls` is `[]`.
`WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP` (literal `true`) permits `http://`
pages. There is deliberately no private-CIDR allowlist like the webhook
one: a webhook POSTs blind, but a preview renders the fetched page back to
the poster, so an allowed private range would turn the fetcher into a
read-SSRF for any member. Intranet links stay plain links.

#### Rendering

`link-unfurls.tsx` renders each card after the body with the quote rule
(1px `muted-foreground/40` left border, `pl-3`): site name and the real
host (muted; a page picks its own name and title, so the host is what proves
the destination), title clamped to two lines as
the link (`target=_blank rel="noopener noreferrer"`), description clamped to
3 lines, then the image (max 360 px wide, sized from `imageWidth` /
`imageHeight` so nothing jumps). An `image` unfurl renders as an image block
that opens the lightbox. The author sees an `×` per card on hover (and in
the touch actions) to remove it. Hidden when the message is collapsed,
deleted, being edited, or pending.

### Risks and Mitigation

- **SSRF.** All fetches go through `safeGet`: private ranges refused at
  resolve and at connect, every redirect hop re-checked, byte caps and one
  deadline. No URL is logged; failure lines name only the host.
- **Spoofed cards.** Card text comes only from the server's fetch; the
  client never builds a card from body text. Card text renders as text
  nodes. A linked site that renders its users' raw HTML unsanitized can let a
  user steer the card of that site's page through the `<body>` fallback
  (stray close tags escape the body-top rule); the card still shows the
  real host, and no surveyed unfurler defends further.
- **Stored XSS through images.** Bytes are sniffed; only png/jpeg/gif/webp
  are stored, and `/images/:id` derives Content-Type from the extension.
- **Load.** Bounded concurrency, per-host serialization, a 24-hour cache,
  3 links per message, and the existing 30-per-10-s message write throttle.
- **Deploy skew.** The frontend treats a missing `unfurls` or
  `thumbnailVersion` as "none"; a 404 from the dismiss route hides the `×`
  action's effect silently.
