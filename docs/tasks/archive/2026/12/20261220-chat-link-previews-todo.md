# Chat link previews and inline images — todo

Design: [chat-link-previews.md](../../../../design/chat-link-previews.md)

Branch: `feat/chat-link-previews`. Built by parallel agents with disjoint
file ownership on top of a shared DTO contract committed first.

## Contract (lead)
- [x] Design doc, chat.md / chat-markdown.md amendments, design README row
- [x] `ChatUnfurlDto`, `unfurls`, `thumbnailVersion` / `thumbnailHash` on
      backend `chat.types.ts` and frontend `api/chat.ts`
- [x] Frontend slot `message-attachments.tsx` wired into `message-item.tsx`,
      with stub `message-images.tsx` / `link-unfurls.tsx`
- [x] Backend fetcher interface stub `chat/unfurl/fetch-preview.ts`

## Backend A — fetch layer
- [x] `safeGet` (GET, headers, bytes, manual redirects ≤3, re-check each hop)
- [x] `fetchLinkPreview`: HTML head parse (htmlparser2), OG/Twitter/title,
      direct image links, og:image download, magic-byte sniff, size caps
- [x] Unit tests (local HTTP server via allowed CIDR / http knob)

## Backend B — storage + integration
- [x] Prisma `LinkPreview`, `ChatMessageUnfurl` + migration
- [x] `ChatUnfurlService`: link pick, row sync, in-process queue, cache,
      re-host via ImageService, notifyUpdate
- [x] Hook post / edit / softDelete; `unfurls` in MESSAGE_INCLUDE / toDtos
- [x] Dismiss route (author only, 204, update event)
- [x] `thumbnailVersion` / `thumbnailHash` in REFS_INCLUDE / toRefDtos
- [x] Env flags + README; unit tests

## Frontend C — inline images + lightbox
- [x] `message-images.tsx` (ThumbHash-sized button thumbnails)
- [x] Drop inline chip for thumbnail-bearing image refs (`message-body.tsx`)
- [x] `components/image-lightbox.tsx`
- [x] Re-pin on late growth in `conversation.tsx`
- [x] Tests

## Frontend D — unfurl cards
- [x] `link-unfurls.tsx` cards (quote rule, sized image, image kind → lightbox)
- [x] `dismissUnfurl` API + author `×` (hover and touch actions)
- [x] Tests

## Integration (lead)
- [x] `pnpm verify:fast`, backend unit tests, builds
- [x] Browser smoke with unfurl on (local dev)
- [x] /self-review, PR (#1329)

## Review

- Four agents ran in parallel on disjoint files over a lead-committed
  contract (DTOs, slot component, fetcher stub). Integration needed only
  `channelId` on `MessageImages`, a picture-only body rule, and deleting the
  stale re-hosted image on refetch.
- Browser smoke (unfurl on, real GitHub page and Wikimedia PNG): OG card
  with re-hosted image, image-kind lightbox, author dismiss persisted, an
  image document URL drawn as a picture with no URL line, lightbox Open,
  pinned to bottom on arrival, no console errors.
- Server-side image ids sit at the bucket root (`GET /images/:id` takes no
  prefix); `LinkPreview` gained a `pending` placeholder status for the FK.
