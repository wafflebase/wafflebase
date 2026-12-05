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
