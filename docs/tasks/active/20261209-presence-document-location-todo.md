# Where a person is: document location in the profile card

**Created**: 2026-12-09

Issues #1220 ("Active now") and #1256 ("follow a person into their
document") both need "which document is this person in?". Instead of a new
"Active now" page (#1250, closed unmerged), the answer goes in the
`ProfileCard` the sidebar Online list already opens. Design:
[chat-presence.md § Where a person is](../../design/chat-presence.md#where-a-person-is).

Settled with the user: the card only (the Online row is unchanged); no
cross-document Follow (in-document `followPeer` stays); drop Copy email;
"Show which document I'm in" on by default.

## Backend

- [x] `ChatPresence.documentId`, `User.presenceShowDocument` + migration
- [x] `PUT /chat/presence` takes `documentId`; fast path only when unchanged
- [x] `{t:'loc',u}` bus event, hub routing, SSE `location`
- [x] `GET /workspaces/:wid/chat/presence/:userId/location`
- [x] `GET`/`PUT /chat/presence/show-document`
- [x] Specs

## Frontend

- [x] Reporter sends the route's document id, at once on change
- [x] Stream `location` event invalidates the location query
- [x] ProfileCard "In" row (document / this document / none / restricted)
- [x] Copy email removed
- [x] NavUser "Show which document I'm in"
- [x] Tests

## Verify

- [x] Unit tests, lint, backend integration specs
- [x] Two users in a running stack: card shows the document, live update,
      hidden setting, restricted
- [x] impeccable critique/polish of the card; desktop + 393px phone shots
- [x] /self-review (3 rounds, the bound), PR #1260 (Fixes #1256, closes #1220)

## Review

- Backend and frontend were built in parallel by two agents against a
  contract fixed up front (wire shapes above, in chat-presence.md).
- Full-stack check on this checkout (backend :3100 on a separate database
  `wafflebase_presence_loc`, frontend :5190), teammate simulated with curl:
  document link, live switch to a long title, restricted, none, and the
  account menu item, desktop and 393px.
- Impeccable critique (design review + detector; detector clean, regex
  mode only). Fixed: card ran off a phone screen (opens below the row on a
  phone now), ↗ read as "new tab" (chevron), truncated title had no full
  text (`title`), "In this document" anatomy differed from the link row,
  hover wash wider than the content column, accessible name did not lead
  with the visible text, menu item did not say who sees it, DESIGN.md's
  account menu list.
- /self-review: 3 rounds, each round's blocking findings fixed in its own
  commit (see the lessons file); the round-3 fixes await a human read.
- Before → After at 393×659 published to `assets/pr-1260`.
- Left, by decision: no location on the Online row itself; Copy email
  stays removed; restricted stays a row; Message keeps first focus; the
  setting is not mirrored in Settings → Privacy (follow-up).
