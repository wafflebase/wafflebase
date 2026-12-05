**Created**: 2026-12-05

# Lessons — Active now (#1220)

- The documents list's presence is decorative by design: `attachMeta` treats
  the Yorkie admin call as best-effort and ordering reads Postgres
  `updatedAt`. "Active now" is the one list where presence is the *content*,
  so an empty Yorkie answer renders the empty state rather than an error —
  same degradation, different meaning. Worth keeping in mind if presence ever
  moves to a push channel: the page would then need to distinguish "nobody is
  in a document" from "we could not ask".
- Excluding the caller has to happen server-side: the client sees only the
  projected `DocumentEditor` (username/photo/email), and matching that against
  the signed-in user in React would duplicate identity rules that the backend
  already owns. `req.user` is the full Prisma `User`, so email is at hand.
- `NavMain`'s badge was hardcoded to read ", N unread" to screen readers.
  A second badge consumer made that wrong; `NavItem.badgeLabel` keeps chat's
  wording and lets this one say "in a document now".
- A new lazy route costs more chunks than its own: anything it imports that
  only one other chunk imported gets hoisted into a chunk of its own. The
  first build added four (`active-page`, a shared query-key module,
  `folder-path`, `IconUsers`) and failed `verify:frontend:chunks` at 301
  against a 299 cap. Three of the four were avoidable by choosing modules the
  page's chunk neighbours already pay for: the query key and its interval
  moved next to `fetchActiveDocuments` in `api/workspaces.ts` (the sidebar and
  the page both import that already), and both the nav row and the empty state
  draw `IconUser` — already its own chunk for chat, board and settings —
  rather than the group glyph. 299 of 299 after that, with `active-page` and
  `document-presence-avatars` the two genuinely new chunks and the eager set
  unchanged at four scripts. Measure with a before/after build diff of chunk
  names: which module hoists is not obvious from the import list.
- A chunk budget buys shape, not behaviour. `folder-path` hoists the same way,
  but dropping to a bare folder name made the Folder column ambiguous between
  two folders that share a leaf name, so the page walks the chain itself (ten
  lines, no import) and still renders the path. An unresolvable folder id
  renders "—": saying "Documents" there would assert the root, which is a
  wrong answer rather than a vague one.
- The query key is only shared if both readers build it from the *same*
  value. The page keys on the `:workspaceId` URL segment, so the sidebar badge
  reads that segment too — keying it on `currentWorkspace.id` while the URL
  carries the slug left two cache entries polling the same endpoint.
