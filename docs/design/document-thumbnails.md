---
title: document-thumbnails
target-version: 0.6.26
---

# Document thumbnails and list previews

## Summary

The documents list showed a 16px type icon for every row except images
≤2 MB, whose thumbnail was the full original downloaded into a `blob:` URL
— and that thumbnail flashed back to the icon and re-downloaded every 5 s
in production. This design fixes the flicker at its root and gives every
document type a stored preview: two small renditions per document plus a
ThumbHash placeholder, generated in the browser and served from immutable,
versioned URLs. On top of them the list gains a grid view, 40px row
thumbnails, a quick-look lightbox and a Recents row.

## Goals / Non-Goals

Goals:

- No thumbnail flicker or re-download on the 5 s presence poll, or on any
  other re-render or remount of the list.
- A preview for every document type: sheet, doc, slides, note, board
  (editor captures) and image, PDF (rendered from the stored file).
- A grid view with density presets, persisted per browser.
- Quick look (Space, ←/→) and a Recents row on the workspace root.
- A layout that works at phone width (two-column grid, scrolling Recents).

Non-Goals:

- Server-side rendering (sharp, headless browsers, LibreOffice). The
  backend stores and serves bytes; it never decodes an image.
- Previews for the generic `file` type (zip, docx kept as a file, …). They
  keep their type icon.
- Multi-page previews, video posters, animated GIF thumbnails.
- Thumbnails on the anonymous share page and the v1 REST API.

## Why client-generated renditions

Every renderer this product has lives in the browser: the sheet, docs,
slides and board engines paint to Canvas, PDF.js renders PDFs, and the
browser already decodes every image format we accept. The template gallery
made the same call ([template-gallery.md](template-gallery.md),
`lib/thumbnail-capture.ts`). Rendering on the server would mean a second
renderer per document type (or a headless browser fleet) to produce a
picture the editor already has on screen, plus a native image dependency
(sharp) and a decode surface for untrusted uploads in the API process.

The client does the expensive part once, at a moment it already holds the
picture — an upload, an editor going idle, a viewer that just downloaded the
file — and the server only validates and stores two small files.

The trade-off: a document nobody has opened in an editor since this shipped
has no preview until someone does (CRDT types), or until an editor scrolls
past it in the list (image/PDF backfill). The type icon covers the gap.

## Storage

`Document` gains four nullable columns
(`packages/backend/prisma/schema.prisma`, migration
`20261213100000_document_thumbnails`):

| Column          | Meaning                                                  |
| --------------- | -------------------------------------------------------- |
| `thumbnailSmId` | Blob id of the `sm` rendition (longest edge ≤160px)      |
| `thumbnailLgId` | Blob id of the `lg` rendition (longest edge ≤800px)      |
| `thumbnailHash` | Base64 ThumbHash (≤64 chars) for the blurred placeholder |
| `thumbnailAt`   | When the current pair was written; the cache version     |

Blobs go through the existing `FileService` (the `wafflebase-files` bucket,
same as PDF and image originals). Both renditions keep the source aspect
ratio and are WebP, falling back to PNG and then JPEG when the browser
cannot encode WebP (Safari silently returns PNG for a WebP request, so the
encoder checks the type it got back).

Clients never see blob ids. Lists, search results, the trash list and the
single-document GET expose two derived fields
(`withThumbnail` in `document-thumbnail.ts`):

- `thumbnailVersion` — `thumbnailAt` as ISO, or `null` when none.
- `thumbnailHash` — the ThumbHash, or `null`.

Writing a thumbnail never touches `updatedAt` and fires no webhook event, so
a preview refresh does not reorder the "last modified" list
([documents-last-modified.md](documents-last-modified.md)).

Lifecycle: permanent delete removes both blobs (document controller, v1
`DELETE`, account deletion); copying a document copies its thumbnail with
`FileService.copy` (best effort — a failure leaves the copy without one).

## Routes

### `PUT /documents/:id/thumbnail`

JWT, gated like rename (workspace membership). Multipart: files `sm` and
`lg`, text field `hash`. Validation (`thumbnailRendition`,
`thumbnailHash`):

- `sm` ≤64 KB, `lg` ≤512 KB (Multer cuts off at 512 KB while reading).
- `image/webp`, `image/png` or `image/jpeg`, and the leading bytes must
  match the declared type, so HTML labelled `image/png` is rejected.
- `hash` is base64, ≤64 chars.

The handler stores both blobs, swaps the ids in a transaction that locks
the live row (`SELECT … FOR UPDATE`), then deletes the replaced blobs. If a
store fails, or the document was trashed mid-upload, the new blobs are
deleted and the request fails. Returns `{ thumbnailVersion, thumbnailHash }`.
Throttle 600/min.

### `GET /documents/:id/thumbnail?size=sm|lg&v=<version>[&token=]`

Same access resolution as `GET /documents/:id/file` (`assertCanRead`: a
workspace member, or a matching share-link `token`). 400 for an unknown
size, 404 when there is no thumbnail. The `Content-Type` comes from the
extension of the server-created blob id, never from storage metadata, plus
`X-Content-Type-Options: nosniff`.

### Immutable, versioned URLs

The response carries `Cache-Control: private, max-age=31536000, immutable`.
`v` is the document's `thumbnailVersion`; a new write changes the URL rather
than invalidating a cached one. That is what makes the list cheap: a poll
that returns the same version renders the same `src`, and a remount is a
memory- or disk-cache hit with no request at all. The server does not check
`v` against the stored version — it is only a cache key, and a stale `v`
merely caches the newer image under an old URL nobody asks for again.

Responses never expose the internal blob ids: every document response
(JWT controller and REST v1, including create, copy, PATCH, trash and
restore, the v1 file upload, template use and demo copy) goes through
`withThumbnail()`.

A rendition replaced by a concurrent upload between reading the row and
reading the object is gone from storage; `FileService.getObject` answers a
missing key with 404, not a 500.

Blob cleanup: hard delete, account deletion and workspace deletion remove
each document's thumbnail blobs (and, for workspace deletion, the original
file blobs, which previously leaked). The two workspace-level deletions read
the blob ids with `lockWorkspaceBlobIds` (`src/file/document-blobs.ts`):
`SELECT … FOR UPDATE` on the document rows inside the deleting transaction,
the same row lock `setThumbnail` takes, so a preview uploaded concurrently
is either read and deleted or finds its row gone and discards itself. The
blobs are deleted after the commit.

The GET throttle is 600/min so a grid of 50 cards on a cold cache does not
hit the global 120/min limit.

## Generation triggers

All generation lives in `packages/frontend/src/lib/document-thumbnail.ts`:
`makeRenditions(source)` (step-down scaling → `lg`, `sm` from `lg`,
ThumbHash from a ≤100px copy, size-capped encoding) and
`publishThumbnail(id, source)` (renditions + `uploadThumbnail`; never
throws; remembers a 403/404 for the session so an idle viewer never
re-PUTs; patches cached document lists through `bindThumbnailQueryClient`
so the list updates before the next poll).

| Type                                | Trigger                                                                                                                                                                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| sheet, doc, slides, note, board     | `useThumbnailAutoCapture` in each editor view. Armed only by a local edit (Yorkie `local-change`), then captures 30 s after the last edit, when the tab is hidden, and on unmount, through the template gallery's thumbnail sources (`captureThumbnailCanvas`: the source canvas goes straight to `makeRenditions`, with no intermediate WebP decoded back). Skips a picture whose `sm` rendition is byte-identical (SHA-256) to the last one. A failed upload leaves the edit pending for the next trigger. Signed-in editors only. A doc only once it is known to be no official form (`GET documents/:id/field-list`): what is typed in one could be read in its picture. |
| image, PDF — upload                 | The upload queue (and chat's share-file) calls `thumbnailFromLocalFile(id, file, kind)` right after the document is created: images decode the local `File`, PDFs render page 1 from its bytes; no download. It registers in the same once-per-session memory as the list backfill, so the uploader's list joins it instead of downloading the original. |
| image — viewer                      | `ImageViewer`'s `onImageLoaded` hands the already-downloaded bytes to `backfillThumbnailFrom`.                                                                                                                                                                                  |
| PDF — viewer                        | `PdfViewer`'s `onDocumentLoaded(pdf)` hands the already-parsed document to `backfillThumbnailFromPdf`, so opening a PDF never downloads it twice.                                                                                                                              |
| image, PDF — list                   | `DocThumbnail` calls `backfillBlobThumbnail(doc)` once a tile without a thumbnail scrolls into view (IntersectionObserver), for every signed-in member (the PUT's gate is membership) — never for a share-link viewer.                                                         |

### Backfill limits

`backfillBlobThumbnail` downloads the original through `fetchWithAuth`,
renders it (image: `createImageBitmap`; PDF: page 1 through the same legacy
pdfjs build and worker as `pdf-viewer.tsx`, imported on demand) and
publishes. It:

- dedupes in-flight work per document id across every caller;
- runs at most 2 at a time; the rest wait in a queue with no cap of its
  own, because only on-screen tiles are in it (a cap turned visible tiles
  away and left them as icons until scrolled off and back);
- takes an `AbortSignal`: `DocThumbnail` aborts when its tile leaves the
  viewport or unmounts, so fast scrolling does not pile up downloads. The
  shared attempt counts its callers' interest and is cancelled only when
  every one has aborted (an upload or viewer caller, with no signal, keeps
  it alive); an aborted attempt is retried the next time a tile comes into
  view;
- forgets, rather than remembers, a PDF viewer's render cut short by the
  viewer closing (its loading task destroyed);
- skips originals over 25 MB, checking `Content-Length` before reading;
- decodes straight to the `lg` edge (`createImageBitmap` resize options,
  after reading the intrinsic size), so a large photo is never decoded at
  full resolution on the main thread;
- remembers successes and failures for the session, so it never retries in
  a loop.

A thumbnail `<img>` that fails (for example while the session cookie is
being refreshed) retries once after 6 s with a cache-busting parameter and
only then falls back to the type icon.

`DocThumbnail` loads the library with a dynamic `import()`, so a list whose
thumbnails all exist never downloads the generator chunk.

## List UX

### `DocThumbnail`

`app/documents/doc-thumbnail.tsx`, `size: "sm" | "lg"`. With a
`thumbnailVersion` it is a plain `<img loading="lazy" decoding="async">` on
the versioned URL, painted over the decoded ThumbHash (a module-level cache,
one decode per hash). No fetch and no object URL live in component state —
the browser's HTTP cache is the cache. A load error falls back to the type
icon and retries when a new version arrives. Without a thumbnail it shows
the type icon on a muted tile. Images fill their box (`object-cover`);
pages (PDF, doc, slides, …) are shown whole (`object-contain`) at `lg`.

### Table rows

Rows show a 40×40 `sm` thumbnail for documents that have one or are
images/PDFs (which can get one), and the 16px type icon otherwise.

### Grid view

`document-grid.tsx` draws the same `table.getRowModel().rows` as the table,
so sort, filter, pagination, selection, shift-range, drag (`encodeDocDrag`),
folder drop targets and arrow-key navigation are shared, through one
`rowInteractions(row)` used by both views. Folders render as compact cards
first; documents as cards with a 16:10 `lg` thumbnail, type icon, title,
modified time, presence avatars, discussion chip, a hover/selection
checkbox and the row menu. The grid uses
`repeat(auto-fill, minmax(var(--card), 1fr))` with card widths 160/220/300px
for densities S/M/L, and two columns under the list's `@md` container width.
A "View options" menu offers the sort the grid has no header row for.

The List/Grid toggle (`aria-pressed`) and density persist in `localStorage`
(`wafflebase:documents:view`, `wafflebase:documents:density`), every access
in try/catch. No new single-key shortcuts: they would collide with the
list's keyboard model (`use-list-keyboard.ts`).

### Quick look

`quick-look.tsx`, a Radix Dialog lightbox. It shows an image document's
original (a same-site `<img>` carries the auth cookie), else the `lg`
thumbnail, else a large type icon with "No preview yet", with title, type,
owner, modified time and "N of M". ←/→ step through the documents the list
currently shows — filtered and sorted, across pages, folders skipped —
clamped at both ends; Esc closes; Enter or Open navigates like a row click.

Opened by:

- **Space** on a focused document row or card. This takes Space from
  selection: in the list's file-manager keyboard model Space toggled the
  focused row's checkbox. Now Space previews (Finder's convention) and
  **Shift+Space** toggles selection; Space on a folder, which has no
  preview, still selects it. Checkbox clicks and Shift-click ranges are
  unchanged.
- **Quick look** in a document's row menu, for pointer and touch users.

The lightbox tracks its document by id, not index, so a poll that reorders
the list keeps it on the same document, and it closes if that document
leaves the list.

### Recents

`recents-row.tsx`: one row of up to 6 large cards for the most recently
modified documents across the whole workspace, loaded from
`GET /workspaces/:wid/documents/recent?limit=` (limit 1–24, default 6) so
documents inside folders count too. It is shown only on the workspace root with no folder, search
or type filter active, on the first page, and not on a samples-only
workspace (the onboarding panel covers that). Hidden under 3 documents. On
a narrow container it scrolls sideways with snap.

## The flicker, root cause

Three causes compounded, and each is fixed on its own:

1. **Poll-driven renders.** `workspace-documents.tsx` (and
   `documents/page.tsx`) destructured `isFetching` from a query with
   `refetchInterval: 5000`. React Query re-renders only for result fields a
   component reads, and `isFetching` flips twice per poll, so the whole list
   re-rendered every 5 s even when the data was equal. The pages now read
   `isFetching` only in the error state's Retry and default `data` to a
   stable constant.
2. **Remounting cells.** `document-list.tsx` built `const columns = [...]`
   inside the component. `flexRender` renders a `cell` function as a
   component type, so a new arrow per render was a new component per cell:
   every re-render unmounted and remounted every cell. The column
   definitions are now module constants (`COLUMNS`) and read the list's
   handlers and state from the table's `meta` (`RowActions`).
3. **Thumbnail held in state.** `ImageThumb` fetched the full original into
   a `blob:` object URL kept in component state. A remount lost the URL,
   showed the icon, and downloaded the whole file again. `DocThumbnail`
   uses a plain `<img>` on an immutable URL, so even a remount is a cache
   hit. `ImageThumb` is deleted.

Tests pin all three: `document-list-stable-cells.test.tsx` asserts the
title link, thumbnail `<img>` and row menu are the same DOM nodes across
equal-data re-renders with no `fetchWithAuth` calls, and
`workspace-documents.test.tsx` asserts an equal-data refetch does not
re-render `DocumentList`.

## Risks and mitigation

- **Stale previews of CRDT documents.** A preview is as fresh as the last
  edit made in a browser that ran the capture; edits made only through the
  API or CLI never refresh it. Acceptable for a preview; the editor
  recaptures on the next local edit.
- **Edit traffic.** An active editor uploads at most once per 30 s idle
  window, and not at all when the picture is unchanged.
- **Backfill cost.** A list of large images or PDFs without thumbnails
  downloads originals once (≤25 MB each, two at a time) for one viewer, then
  never again for anyone. A PDF opened in the viewer is downloaded a second
  time for its backfill; threading the viewer's bytes through
  `pdf-collab.tsx` would remove that.
- **Read-only viewers.** Backfill is offered to any workspace member (any
  member can edit today); a future read-only role would download once and
  get a 403, which the library remembers for the session.
- **Untrusted uploads.** The server never decodes the image, enforces size
  caps and checks magic bytes against the declared type, and serves with a
  type derived from its own blob id plus `nosniff`.
- **v1 API surface.** `/api/v1` document responses go through
  `withThumbnail()` like the JWT routes, so they carry `thumbnailVersion`
  and `thumbnailHash` instead of the internal columns.
