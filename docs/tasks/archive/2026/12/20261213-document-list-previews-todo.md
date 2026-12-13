# Document list previews — todo

Goal: fix the 5 s thumbnail flicker on the documents list and make previews
useful: stored thumbnails for every document type, a grid view, quick look,
recents, and a phone layout. Design: docs/design/document-thumbnails.md.

## Root cause (flicker)

- `workspace-documents.tsx` polls the list every 5 s (`refetchInterval`) and
  destructures `isFetching`, so each poll re-renders `DocumentList`.
- `document-list.tsx` rebuilds `columns` every render; `flexRender` treats
  each new `cell` arrow as a new component type, so every cell remounts.
- `ImageThumb` keeps its object URL in local state → icon, full-blob
  re-download, new `blob:` URL every 5 s (observed in production).

## Items

- [x] 0. Flicker: stable column defs, no poll-driven re-render, thumbnail
      survives remount (plain `<img>` on a versioned immutable URL)
- [x] 1. Grid view + persistent List/Grid toggle + density presets;
      list thumbnails 16px → 40px
- [x] 2. Stored thumbnails: Prisma fields, `PUT/GET /documents/:id/thumbnail`
      (immutable, versioned URL), list endpoints return version + hash
- [x] 2b. Image/PDF renditions generated client-side on upload and backfilled
      on view / on list visibility for editors
- [x] 3. CRDT documents (sheet/doc/slides/note/board) captured on editor
      idle/close through the existing `thumbnail-capture` sources
- [x] 4. Quick look: Space opens a lightbox, ←/→ moves between documents
- [x] 5. ThumbHash placeholder, Recents row, phone 2-column grid
- [x] Design doc + image-viewer.md Non-Goals update
- [x] Tests (backend Jest, frontend Vitest), verify:fast, frontend/backend build
- [x] Browser check (local dev, Playwright): grid, phone, quick look,
      Recents, flicker, backfill, CRDT capture
- [x] Review: 3 parallel lenses (correctness, security/perf, UX/a11y);
      15 findings, all fixed
- [x] verify:self (pre-push), PR #1283
- [x] Local /code-review (high): 10 findings, all verified real and fixed
      (shared backfill cancellation, 404 on a deleted blob, removed queue
      cap, auto-capture retry, withThumbnail coverage, locked blob read on
      workspace delete, PDF teardown, single encode, blob-id helper, one
      backfill gate)

## Review

Built by a parallel workflow: backend, capture, list and quick-look agents
on disjoint files against a contract written first (`types/documents.ts`,
`api/thumbnails.ts`), then an integration agent, three review lenses and a
fix agent.

Browser evidence (local dev, seeded folder of 6 JPEGs + one of each CRDT
type):

- Flicker: across 12 s (3 list polls) the 6 thumbnail `<img>` nodes were the
  same DOM nodes, 0 image nodes were removed, and 0 thumbnail/file requests
  were made. On main every poll replaced the node and re-downloaded the
  original.
- Backfill: the 6 seeded images had no thumbnail; opening the folder
  generated and stored all 6.
- CRDT capture: editing a sheet and navigating back PUT its thumbnail, and
  the Recents card and list row showed it immediately.
- A full-page navigation away from an editor (not an SPA route change) does
  not capture on unmount; the 30 s idle and `visibilitychange` triggers
  cover that path.

Deliberate deviations from the research roadmap:

- Renditions are generated client-side and only stored by the server, so
  the backend gains no native image dependency (sharp/pdfium).
- Space on a document now opens quick look; Shift+Space toggles selection.
