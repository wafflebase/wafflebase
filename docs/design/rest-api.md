---
title: rest-api
target-version: 0.3.7
---

# REST API and API Key Authentication

## Summary

A versioned REST API (`/api/v1/`) plus workspace-scoped API keys lets
external programs read and write Wafflebase data without a browser
session. Cell data is accessed through a server-side Yorkie client that
attaches to the CRDT document on each request, so API mutations merge
conflict-free with live collaborative edits. The companion CLI design —
which consumes this surface — lives in [cli.md](cli.md).

### Goals

- Let external systems (scripts, integrations, other services) access
  document and cell data without a browser session.
- Provide a workspace-scoped API key that any member can create, list, and
  revoke from the web UI, carrying that member's own authority.
- Expose full CRUD for documents, tabs, and cells through a stable,
  versioned REST API.
- Provide read/write access to word-processor (Docs) content via a
  single content endpoint pair.
- Reuse Yorkie CRDT for cell reads and writes so that API mutations
  merge conflict-free with live collaborative edits.

### Non-Goals

- Real-time streaming or WebSocket API (clients use Yorkie directly for
  that).
- Granular per-document or per-cell permission scoping on API keys
  (may be added later).
- Usage metering or per-key quota accounting. (A global request rate
  limit *is* enforced — see §5.9 Rate limiting.)
- Frontend UI for API key management beyond the existing workspace
  settings page.
- MCP server and block-level Docs writes were non-goals here; both are now
  covered by [remote-mcp.md](remote-mcp.md).

## Proposal Details

### 1. API Key Model

A `ApiKey` Prisma model stores hashed keys scoped to a workspace.

```
ApiKey
  id          String    PK, UUID
  name        String    human-readable label
  prefix      String    first 8 chars of raw key (e.g. "wfb_ab12"), for display
  hashedKey   String    unique, SHA-256 of the full key
  workspaceId String    FK → Workspace (CASCADE delete)
  createdBy   Int       FK → User
  scopes      String[]  default ["read", "write"]
  lastUsedAt  DateTime? updated on each successful auth
  expiresAt   DateTime? optional expiration
  revokedAt   DateTime? soft-revoke timestamp
  createdAt   DateTime  default now()
```

**Key format**: `wfb_` + 32 bytes of `crypto.randomBytes` encoded as
base64url (~47 characters total). The raw key is returned exactly once
at creation time. Only the SHA-256 hash is stored.

### 2. API Key Management Endpoints

All management endpoints require JWT authentication (existing
`JwtAuthGuard`) and workspace **membership**.

```
POST   /workspaces/:workspaceId/api-keys       Create key (returns raw key once)
GET    /workspaces/:workspaceId/api-keys       List keys (prefix only, no hash)
DELETE /workspaces/:workspaceId/api-keys/:id   Revoke key (sets revokedAt)
```

Membership, rather than ownership, is the right bar because of step 5 of the
authentication flow below: a key's request identity is `createdBy`, so it acts
as **the member who minted it** and not as the workspace. `WorkspaceScopeGuard`
re-checks that membership per request, and `/api/v1` carries no
workspace-administration routes, so a member's key reaches nothing that member
cannot already reach through the web UI. An owner-only gate therefore prevented
no privilege, and only kept members off the CLI and the v1 API.

What the role does decide is **whose** keys you administer. The controller
reads it off the member row `assertMember` already returns and passes a scope
down to the service:

| Caller | `GET` returns | `DELETE` accepts |
| --- | --- | --- |
| member | keys they minted | keys they minted |
| owner | every key in the workspace | any key in the workspace |

A key outside the caller's scope answers `404`, not `403`. The two are
indistinguishable to a caller who cannot see the key either way, and `403`
would confirm that another member's integration exists — workspace information
that a scoping rule has no business disclosing.

### 3. Authentication Flow

`CombinedAuthGuard` inspects the request and delegates:

```
Request arrives
  ├─ Authorization header starts with "Bearer wfb_"
  │   └─ ApiKeyAuthGuard
  │       1. Hash the token with SHA-256
  │       2. Look up by hashedKey
  │       3. Reject if revokedAt is set or expiresAt has passed
  │       4. Update lastUsedAt (fire-and-forget)
  │       5. Set req.user = { id: createdBy, workspaceId, scopes, isApiKey: true }
  │
  └─ Otherwise
      └─ JwtAuthGuard (existing cookie-or-Bearer flow)
```

The v1 API endpoints use `CombinedAuthGuard`. Neither it nor
`WorkspaceScopeGuard` reads `scopes` — the guards prove the key is valid and
bound to the workspace, nothing more — so every v1 controller also mounts
**`ApiKeyWriteScopeGuard`**
(`packages/backend/src/api/v1/api-key-write-scope.guard.ts`), which refuses an
API-key caller without the `write` scope on any `POST` / `PUT` / `PATCH` /
`DELETE`. A key minted with `scopes: ['read']` gets a `403` from every
mutating v1 route.

It is one guard keyed on the HTTP method rather than a check written per
handler, because the per-handler form is an absence waiting to happen: it was
present on `documents.delete` and `files.upload` and missing from the other
seven mutating routes, which made the surface *read* as covered while
`PUT …/content` — a destructive replace of a document's whole content — was
open to a read-only credential. A new mutating route is gated the moment it
is added to a controller that mounts the guard. JWT callers are unaffected:
their authority is workspace membership and document ownership, resolved by
the per-handler checks.

Existing endpoints continue to use `JwtAuthGuard` only. `JwtStrategy` accepts JWTs from
both the `wafflebase_session` cookie and the
`Authorization: Bearer` header so the CLI can call JWT-guarded
endpoints with its OAuth-issued access token (see [cli.md](cli.md)
"Login flow").

### 4. Yorkie Service

A backend service maintains a single Yorkie `Client` connected to the
Yorkie server. Each REST API call uses a short-lived document
attachment:

```
withDocument(documentId, callback):
  doc = new Document("<prefix>-{documentId}")  // sheet- or doc- prefix
  client.attach(doc, syncMode: manual)
  try:
    result = callback(doc)
  finally:
    client.detach(doc)
  return result
```

This pattern is stateless and safe for concurrent REST calls. Yorkie's
CRDT ensures that writes from the API merge conflict-free with live
user edits.

**Configuration**: `YORKIE_RPC_ADDR` environment variable (default:
`http://localhost:8080`).

**Dependency**: `@yorkie-js/sdk` is in `packages/backend/package.json`,
matching the version used by the frontend (both pin `@yorkie-js/sdk`
0.7.13; the frontend also uses `@yorkie-js/react` 0.7.13).

**Types**: `SpreadsheetDocument`, `Worksheet`, `TabMeta`, and
`Document` (the Docs root) are re-exported from a backend-local Yorkie
types module. Cell-level types (`Cell`, `Sref`, `CellStyle`) are
imported from `@wafflebase/sheets`.

### 5. REST API v1 Endpoints

All endpoints are prefixed with `/api/v1/` and protected by
`CombinedAuthGuard`. For API key auth, the `:workspaceId` parameter
must match the key's bound workspace. For JWT auth, workspace
membership is checked via `WorkspaceService.assertMember()`.

#### 5.1 Documents (metadata)

```
GET    /api/v1/workspaces/:wid/documents              List documents (?include=editors: add live editors)
POST   /api/v1/workspaces/:wid/documents              Create document
GET    /api/v1/workspaces/:wid/documents/:did         Get document metadata
PATCH  /api/v1/workspaces/:wid/documents/:did         Update document (title, folderId)
POST   /api/v1/workspaces/:wid/documents/:did/copy    Duplicate as `<title> (copy)`
DELETE /api/v1/workspaces/:wid/documents/:did         Move to the trash (?permanent=true: delete for good)
POST   /api/v1/workspaces/:wid/documents/:did/restore Restore a trashed document
```

These delegate to the existing `DocumentService` for Prisma operations.
`POST` accepts `{ title, type: 'sheet' | 'doc' }` (`type` defaults to
`sheet` for back-compat).

`PATCH` reads `title` and `folderId` independently: `folderId: null` returns
the document to the workspace root, and omitting the field leaves it where it
is. The target folder must belong to the route's workspace. There is **no
cross-workspace move here** — the web `PATCH documents/:id` takes a
`workspaceId`, which has no meaning to a credential bound to one workspace.
Renaming is an edit any member may do; filing the document somewhere else is
manager-only (workspace owner or the document's author), matching the web
surface. An API-key caller is held to that same bar, resolved against the
membership of the user who minted the key **as it stands now** — as it is on
`DELETE`.

`DELETE` moves the document to the trash rather than destroying it, the same
contract as the web delete ([document-trash.md](document-trash.md)): a
trashed document answers `404` on every v1 route — metadata, content, tabs,
cells, comments, files — because they all resolve it through
`DocumentService`'s live-only reads. Only the literal `?permanent=true` deletes
the row and its blob, and only once it is in the trash — a live document is a
`404`, so a permanent delete is always the second of two `DELETE`s. `POST .../restore` brings a trashed
document back and is a `404` for one that is live. Both are manager-gated like
`DELETE`. There is no v1 trash listing yet.

`POST .../copy` runs `DocumentCopyService` — the same engine the web "Make a
copy" uses, so every document type is covered by one implementation (see
[document-copy.md](document-copy.md)). It is gated on **workspace membership
alone**, deliberately not the manager bar `DELETE` applies: a copy neither
modifies, moves, nor destroys the source.

#### 5.2 Tabs (spreadsheets only)

```
GET    /api/v1/workspaces/:wid/documents/:did/tabs        List tabs (id, name, type, order)
POST   /api/v1/workspaces/:wid/documents/:did/tabs        Create a sheet tab ({ name?, type? })
PATCH  /api/v1/workspaces/:wid/documents/:did/tabs/:tid    Rename a tab ({ name })
```

Reads and mutates tab metadata on the Yorkie document via `YorkieService`.
Create/rename reuse the shared `@wafflebase/sheets` tab-name helpers
(`generateTabId` / `getUniqueTabName` / `getNextDefaultSheetName` /
`normalizeTabName`) through `packages/backend/src/yorkie/tab-ops.ts`, so CLI/API
tabs follow the same
naming and uniqueness rules as the editor. Create mirrors the editor
`addSheetTab` mutation (`tabs` + `tabOrder` + empty `sheets[id]`); rename returns
`404` (missing), `400` (blank), `409` (duplicate name).

#### 5.3 Cells (spreadsheets only)

```
GET    /api/v1/.../tabs/:tid/cells                    Get cells (optional ?range=A1:C10)
GET    /api/v1/.../tabs/:tid/cells/:sref              Get single cell
PUT    /api/v1/.../tabs/:tid/cells/:sref              Set single cell
DELETE /api/v1/.../tabs/:tid/cells/:sref              Delete single cell
PATCH  /api/v1/.../tabs/:tid/cells                    Batch update cells
```

**Cell representation** (JSON):

```json
{
  "ref": "A1",
  "value": "Hello",
  "formula": null,
  "style": { "bold": true, "textColor": "#ff0000" }
}
```

**Batch update request** (`PATCH .../cells`):

```json
{
  "cells": {
    "A1": { "value": "Hello" },
    "B2": { "value": "42", "formula": "=A1+1" },
    "C3": null
  }
}
```

Setting a cell to `null` deletes it. All mutations within a single
batch request are applied in one Yorkie `doc.update()` call for
atomicity.

An entry may also be a **bare value** — `"A1": "Hello"` for
`"A1": { "value": "Hello" }`, and `"E2": "=SUM(B2:B100)"` for
`"E2": { "formula": "=SUM(B2:B100)" }`, the `=`-prefix rule the CSV
importer already uses. Every CLI recipe writes cells that way, and the
handler used to read `.value` off the string, find `undefined`, and store
an **empty** cell while answering `{"updated": n}` — the shorthand is
accepted because refusing it would 400 five published recipes, and
because storing nothing silently is the worse of the two failures.
Entries that are neither an object, a bare value nor `null` are a `400`.

That envelope is the **wire** body. `wafflebase sheets cells batch` takes
the bare map on `--data`/stdin and adds the envelope itself, so copying
the JSON above into `--data` wrapped it twice and the backend read
`"cells"` as a cell reference (#1030). The command now unwraps a lone
`cells` key, but the two shapes remain distinct: the CLI's input is the
map, this section's is the request.

#### 5.4 Rows and columns (spreadsheets only)

```
POST   /api/v1/.../tabs/:tid/clear    Empty a range, keeping row/column structure
POST   /api/v1/.../tabs/:tid/insert   Insert rows/columns  { axis, index, count }
POST   /api/v1/.../tabs/:tid/delete   Delete rows/columns  { axis, index, count }
POST   /api/v1/.../tabs/:tid/move     Move rows/columns    { axis, srcIndex, count, dstIndex }
```

`axis` is `"row"` or `"column"`, and every index is **1-based**, matching the
A1 refs the rest of the API speaks. `move` rejects a `dstIndex` inside the
moved block `[srcIndex, srcIndex + count)` — that describes moving a block
into itself. Each endpoint echoes back the request it applied; `clear` returns
`{ cleared: <n> }`. Bodies are validated before the Yorkie document is opened,
so a rejected request never attaches.

Insert, delete and move run the **same engine helpers the editor does**
(`applyWorksheetShift` / `applyWorksheetMove`), so formulas, merges, range
styles, conditional formats, validations, chart and image anchors, comment
threads and the index-keyed view state (filter range, hidden rows/columns,
freeze pane) follow the edit — including a cross-tab pass that repoints other
tabs' chart and pivot source ranges at the edited tab.

**Bounds.** The mutation runs synchronously inside one `doc.update()`, and
`rowOrder`/`colOrder` are dense CRDT arrays, so covering row *N* costs *N*
entries whatever `count` says. Every request is bounded by the grid
(`index + count - 1` must be inside 1e6 rows / 18278 columns), and beyond that
each verb is bounded by whatever actually costs it work — `MaxAxisEntries`,
10,000, matching the editor's own `MaxAxisCoverage`:

- **insert** — by how many entries it *materializes*, measured against the
  axis's current length, which is what makes the cap cumulative across
  requests rather than per-request.
- **move** — by `count`. The growth bound does not cover a move: on an axis
  that already spans the block, growth is zero for any `count`, while
  `moveWorksheetAxis` still splices the block out and spreads it back in, so
  its cost is `count` either way.
- **delete** — by the grid alone. It materializes nothing and splices without
  a spread, so "delete every row" stays a single call.

**Two deliberate differences from the editor:**

- **Cached formula values are cleared, not recalculated.** The calculator needs
  a live `Sheet` over a `Store` and is `async`, while this mutation is a
  synchronous `doc.update` callback. `GET .../cells` therefore reports
  `value: null` for formula cells on the edited tab until an editor session
  opens the document and recalculates. Serving a stale number that no longer
  matches the formula beside it would be worse.
- **A move that would split a merged range returns `409`.** `Sheet.moveCells`
  abandons the operation silently; for an API, silence is indistinguishable
  from success. Structural edits on a pivot-output tab or a
  `datasource`/`lakehouse` tab are refused with `400` for the same reason —
  the editor refuses them, and the grid there is regenerated anyway.

#### 5.4.1 Charts (spreadsheets only)

```
GET    /api/v1/.../tabs/:tid/charts           { charts: [...] }
PUT    /api/v1/.../tabs/:tid/charts           Replace the collection; omitted ⇒ deleted
POST   /api/v1/.../tabs/:tid/charts           Add one  { chart }, 409 on a taken id
PATCH  /api/v1/.../tabs/:tid/charts/:chartId  Change some fields  { chart: ChartPatch }
DELETE /api/v1/.../tabs/:tid/charts/:chartId  Delete one
```

A chart is a `SheetChart`; its options are checked against the one table the
editor and the MCP tools use (`CHART_OPTION_RULES`, [charts.md](sheets/charts.md)).

- **A patch writes only what differs**, in one update through
  `applyChartPatch`: objects merge, lists replace, `null` puts an optional field
  back to automatic. Concurrent edits of other fields survive. It answers the
  resulting chart, and `404` for an unknown one.
- **An unknown field** of a whole chart is dropped, since it may come from a
  newer client; inside an option, or anywhere in a patch, it is `400`, since the
  caller would believe it was set.
- **The source is not resolved.** A chart outlives a deleted tab or range
  (`#REF!`), and what `GET` returns must be accepted back.

#### 5.5 Docs content (word-processor documents only)

```
GET    /api/v1/workspaces/:wid/documents/:did/content   Read Document JSON
PUT    /api/v1/workspaces/:wid/documents/:did/content   Replace Document JSON
```

`GET` returns the `Document` root from Yorkie (block tree, page setup,
header/footer, inline metadata included as-is). `PUT` replaces the
Yorkie root with the body JSON. Both reject a spreadsheet document with
HTTP 409 and a message pointing to the matching sheets command (the same
routes also serve `slides` and `note` documents, dispatching on the
persisted type).

**`PUT` validation contract.** The writers dereference much of the payload
unconditionally, so a malformed body would otherwise surface as an HTTP 500
from inside Yorkie *after* a partial write. `PUT` therefore validates the body
up front and answers `400` with the offending path (`blocks[3].inlines[0]`,
`slides[1].elements[2].data`, …) on the first problem it finds. Beyond the
structural checks (`blocks` / `inlines` / `tableData.rows[].cells[].blocks`
must be arrays; a block needs a non-empty `id`, a `type` and a `style` object;
an inline needs a string `text` and a `style` object; a table cell needs a
`style` object) it validates the *values* a block style carries:

- `style.alignment`, when present, must be one of `left`, `center`, `right`,
  `justify`.
- `style.lineHeight` / `marginTop` / `marginBottom` / `textIndent` /
  `marginLeft`, when present, must be **finite numbers** — not numeric
  strings. `null` is treated as absent everywhere: it is how JSON spells "no
  value", and the Tree codec already skips it, so it is a field the writer
  drops rather than a `400`.
- `header` / `footer`, when present, must be objects with a `blocks` array
  (walked with the same block validator) and a finite `marginFromEdge`.
- On a slides body the same block-style value checks are applied to the docs
  `Block`s wherever a deck stores them: text elements, shape text, table-cell
  bodies, group children, `slides[].notes`, and
  `layouts[].placeholders` / `layouts[].staticElements`. (`masters[]` needs no
  walk — a `Master` is `{ id, themeId, background, placeholderStyles }` and
  holds no elements and no `Block`s.) They are the same shape reaching the
  same layout engine and the same exporters.
- Two checks are deliberately *relaxed* on that slides walk, because slide
  text bodies are stored **and read back** verbatim as JSON with no attribute
  codec to normalize them: the structural block checks (`id`, a present
  `style`) are not applied, and `style.alignment` need only be a
  string rather than one of the four allowlisted values. Otherwise a
  `GET` → edit → `PUT` round-trip of an older deck would `400` on what the
  reader itself just handed back. An alignment the exporters do not know is
  dropped at their own closed `Map` lookups. For the same reason, elements
  *nested* inside another one (group children, layout placeholders — a
  `PlaceholderSpec` has no `id` at all) are not held to the `id` / `type` /
  `frame` contract that a slide's own `elements` are; only their text bodies
  are walked.
- `inlines` is the exception to that relaxation, because the *shared* docs
  layout engine cannot survive it missing: `resolveBlockInlines` calls
  `block.inlines.map`, `measureSegments` reads `inline.style.image`,
  `resolveColorAtPosition` reads `inline.style.color`, and the slides PDF/PPTX
  font sweep walks both — so a stored block without `inlines`, or an inline
  without `style`, is a `TypeError` for **every viewer of that deck**, not just
  the caller who wrote it. Rejecting an absent value would 400 the very
  round-trip the relaxation exists to protect, so instead the walk *fills the
  empty shape in*: a missing `inlines` becomes `[]` and a missing inline
  `style` becomes `{}` — semantically identical to the value that was missing,
  and exactly what the readers would otherwise have to assume. The repair
  happens before the write, and the slides arm answers with a re-read of the
  stored deck (inside the same attach), so what the caller sees is what is
  stored — including `meta` after `migrateMeta` has dropped invalid optional
  fields and clamped `pxPerPt` / `slideHeight` to the ceilings every reader
  honours, and `guides` normalized to `[]`. A value that is *present but wrong* is
  still a 400: `inlines` must be an array, each entry an object with a string
  `text`, and a present `style` must be an object.
- The same repair covers every other field a stored deck's readers dereference
  unconditionally. Nothing on read repairs them — `migrateElement` touches
  shapes only — so each absent value becomes its empty shape before the write:
  - a text body's `blocks` → `[]` (`body.blocks.map` in the slides text
    renderer);
  - a block's `style` → `{}` (`ALGN.get(block.style.alignment)` in the PPTX
    exporter);
  - an element's whole `data` → the empty shape its **own type** demands, for
    every type rather than just text, because `element.data.effects?.shadow` in
    the element renderer runs for all of them: `{ blocks: [] }` for a text
    element (whose `data` *is* its `TextBody`, read as `el.data.blocks` by
    `isElementEmpty`), `{ rows: [], columnWidths: [] }` for a table
    (`data.columnWidths.length` in `drawTable`, `data.rows` in the height
    scaler and the PDF exporter), `{ children: [] }` for a group
    (`data.children` in `flattenElements`), `{ categories: [], series: [] }`
    for a chart (`data.series` / `data.categories` in `drawChart`), `{}`
    otherwise;
  - inside a chart: an absent `categories` / `series` → `[]`;
  - inside a table: an absent `columnWidths` / `rows` / `row.cells` → `[]`, a
    `null` row → an empty row, a `null` cell → an empty cell, and a cell's
    absent `style` → `{}` and `body` → `{ blocks: [] }`. The cell repair covers
    `style` as well as `body` because `paintCellFills` reads `cell.style.fill`
    and `paddingOf` reads `cell.style.padding` *before* the body is painted,
    and a `null` cell is repaired rather than skipped because the PDF
    exporter's `for (const cell of row.cells) bodies.push(cell.body)` does not
    tolerate one even though the canvas renderer does.

  Where the empty shape cannot be written back — an array is `typeof 'object'`,
  so a repair on one is an expando that JSON serialization drops — the value is
  rejected with a `400` instead. That rejection is applied at **every** entry
  point that would otherwise repair in place: an element's `data`, a text body
  (a shape's `data.text`, a table cell's `body`), and a docs table cell nested
  in a slide text body. A present-but-wrong structural value (`rows`,
  `columnWidths`, `children`, `series`, `cells` that is not an array; a row or
  cell that is a primitive) is likewise a `400` rather than a silent skip.

  The scope of the guarantee is exactly the list above: a deck stored through
  this endpoint cannot be *missing* a field the shared renderers, layout engine
  or exporters dereference without a guard. It is **not** a full model
  validation — the values inside a repaired collection (a chart series entry, a
  `row.height`, an image `src`) are stored as given, so a deck can still render
  wrongly; it cannot render fatally.

- The element walk is depth-bounded (`MAX_ELEMENT_DEPTH`, 32). Groups nest a
  handful of levels in any real deck, but the walk recurses through
  `data.children` against a 25 MB body limit, which is enough for a compact
  payload to exhaust the stack on an authenticated endpoint.

`GET` → edit → `PUT` stays lossless for docs bodies: the read side of the
Tree codec (`@wafflebase/docs` `model/crdt-attrs.ts`) drops exactly the values
the validator rejects, so a legacy document holding an unknown alignment or a
`NaN` margin is returned already normalized to the block defaults.

Markdown / text / PDF / DOCX serialization is **not** done by the
backend. The CLI imports `@wafflebase/docs` and runs it locally; this
keeps the backend free of native rendering dependencies. See
[cli.md](cli.md) for the local pipeline.

#### 5.6 Images (workspace-scoped blobs)

```
POST   /api/v1/workspaces/:wid/images         Upload an image (multipart `file`)
GET    /api/v1/workspaces/:wid/images/:imageId  Fetch an image blob
DELETE /api/v1/workspaces/:wid/images/:imageId  Delete an image
```

`ApiV1ImagesController` (`packages/backend/src/api/v1/images.controller.ts`)
is guarded by `CombinedAuthGuard` + `WorkspaceScopeGuard` and delegates
to the S3/MinIO-backed `ImageService`. Uploads accept png/jpeg/gif/webp
up to 10 MB and return `{ id, url }`, where `url` points back at this
workspace-scoped `GET` route. Objects are keyed `{workspaceId}/{imageId}`.
The `GET` route sets `Cache-Control: public, max-age=31536000, immutable`
(`packages/backend/src/api/v1/images.controller.ts`): image ids are
opaque and workspace-scoped, so the blob at a given URL never changes and
is treated as safe to cache. Note this is a `public` policy on a
bearer-token URL — a shared proxy/CDN may cache the object without
re-running `CombinedAuthGuard`/`WorkspaceScopeGuard` on later hits.

```
POST   /api/v1/workspaces/:wid/fonts          Store a font embedded in an imported deck (multipart `file`)
```

`ApiV1FontsController` has the same guards and throttle. It accepts TrueType
and OpenType files up to 10 MB whose `fsType` permits embedding, and returns
`{ id, url }` with `url` = `/fonts/<id>`, the public route `meta.fonts` entries
name. See [slides-fonts.md](slides/slides-fonts.md).

#### 5.7 Files (blob documents)

```
POST   /api/v1/workspaces/:wid/files              Upload any file as a document (multipart `file`, optional `title`)
GET    /api/v1/workspaces/:wid/files/:documentId  Download a blob document's bytes
```

`ApiV1FilesController` (`packages/backend/src/api/v1/files.controller.ts`)
is the API-key-capable equivalent of dropping a file on the documents
list, and the only v1 route that creates a blob-backed document. It is
guarded by `CombinedAuthGuard` + `WorkspaceScopeGuard` and throttled at
600/min like the image routes. `POST` additionally requires the `write`
scope from an API-key caller — the guards prove only that the key is
valid and bound to this workspace, so without that check a read-scoped
key could create documents.

Unlike §5.6, which stores a *raw blob* for inline use inside another
document, this creates a first-class `Document` row: `POST` stores the
blob **and** creates the document in one call, deleting the blob if the
row fails, then returns the created document. The browser splits these
into two calls because its upload queue must survive a reload and resume
without orphaning a second blob; a CLI invocation has no resumable state,
so the one-call form is both simpler and safer.

The document `type` is derived server-side from the stored blob id —
`.pdf` → `pdf`, `png|jpg|jpeg|gif|webp` → `image`, everything else →
`file` — by the same extension table that then validates the pairing
(`packages/backend/src/document/document-file-id.util.ts`), so the two cannot disagree. Nothing is
parsed: an uploaded `.xlsx` is stored as bytes, not turned into a
spreadsheet.

`GET` reuses `fileResponseHeaders()`, so it inherits the derived-not-echoed
`Content-Type` rule from [generic-file-upload.md](generic-file-upload.md)
rather than introducing a second serving policy. Caps: 100 MB,
or 25 MB for image extensions.

`DELETE /api/v1/workspaces/:wid/documents/:did?permanent=true` deletes the
stored blob alongside the (already trashed) document row, matching the JWT
delete. A plain
`DELETE` only trashes the document, so its blob is kept for a restore.

#### 5.8 Folders (workspace tree)

```
POST   /api/v1/workspaces/:wid/folders            Create a folder ({ name, parentId? })
GET    /api/v1/workspaces/:wid/folders            List folders (flat; parentId builds the tree)
PATCH  /api/v1/workspaces/:wid/folders/:folderId  Rename ({ name }) or move ({ parentId })
DELETE /api/v1/workspaces/:wid/folders/:folderId  Delete a folder
```

`ApiV1FoldersController`
(`packages/backend/src/api/v1/folders.controller.ts`) is the API-key-capable
equivalent of the web folder routes and delegates to the same
`FolderService`, so the tree, the cycle guard and the non-destructive delete
(descendant folders cascade; their documents `SetNull` back to the workspace
root) are one implementation — see
[workspace-folders.md](workspace-folders.md).

The routes are **nested under the workspace**, unlike the web surface's bare
`folders/:id`. That is not cosmetic: `WorkspaceScopeGuard` is what refuses an
API key minted for a different workspace, and it works by reading
`:workspaceId` out of the path. Mounting `CombinedAuthGuard` on the web routes
instead would leave nothing for it to check, so any valid key could rename or
delete any workspace's folder.

A folder that exists in another workspace answers `404`, not `403` — which
folders a workspace holds is that workspace's own information, the same shape
`getDocumentOrThrow` uses for a document outside the route's workspace.

Renaming is open to any member; moving and deleting are manager-only
(workspace owner or the folder's author). An API key is **not** waved past
that bar: it carries the authority of the user who minted it
(`ApiKey.createdBy`), resolved against their membership at request time rather
than at mint time. So a live owner's key manages the whole tree, a plain
member's key renames but does not move or delete somebody else's folder, and a
key whose minter was demoted or removed does neither — the same answer the web
UI gives each of them. That per-request resolution is exactly why minting is
open to every member (§2): the bar a key clears is its minter's, not its
mint-time role's.

The removal half is enforced twice, deliberately.
`WorkspaceService.removeMember` revokes (`revokedAt`) every key the removed
user minted in that workspace, in the same transaction as the membership
delete — so the removal is permanent and re-adding them later does not
silently reactivate keys nobody re-issued. `WorkspaceScopeGuard` is the live
half: it requires the minting user still be a member *at request time*, which
covers every other way a membership can end and refuses the key immediately
rather than at its next validation. Every v1 controller mounts the guard
except `ApiV1ImageReadController`, which also serves anonymous share-token
viewers and so cannot; it repeats the same scope + membership pair by hand
(`assertCanRead`). `ApiKeyWriteScopeGuard`'s `write` scope is a separate,
earlier gate.

#### 5.9 Rate limiting

The application registers a global NestJS `ThrottlerGuard` via
`ThrottlerModule.forRoot` (default bucket: 120 requests / 60 s). Selected
routes tighten or relax it with `@Throttle`: the OAuth callbacks
(`GET /auth/github/callback`, `GET /auth/google/callback`), `POST
/auth/cli/exchange`, `POST /auth/desktop/session`, `POST /auth/refresh` and
the local account forms (`POST /auth/local/login`, `/signup`) cap at 10/min, and the image endpoints raise to 600/min. Starting a sign-in
(`GET /auth/github`, any `mode`) and `GET /auth/providers` keep the default
bucket. This is coarse
request throttling, not per-key usage metering or quotas.

#### 5.10 Board (granular editing for agents)

A board's whole content is `GET`/`PUT .../content`, but a `PUT` replaces every
element, losing whatever a collaborator changed in between. These routes are
what an agent runs the AI half of a brainstorm with — read the stickies,
cluster them by theme into sections, write a summary — instead of a model
built into the app (PRODUCT.md principle 4: agents and people edit the same
thing; a self-hosted deployment depends on no AI vendor). Implemented by
`api/v1/board.controller.ts`.

| Method | Route | Body | Response |
|--------|-------|------|----------|
| `GET` | `.../documents/:did/board/elements` | — | `{ elements: [{ id, kind, text?, color?, frame, section?, title?, hidden?, locked?, from?, to?, stamps?, votes?, author? }] }` |
| `POST` | `.../documents/:did/board/stickies` | `[{ text, color?, x?, y? }]` or `{ texts, color?, near?, columns? }` | `{ ids }` |
| `POST` | `.../documents/:did/board/sections` | `{ title, elementIds?, layout?: 'wrap' \| 'grid', at?, columns?, frame?, color? }` | `{ id, frame, members, moved }` |
| `PATCH` | `.../documents/:did/board/elements` | `[{ id, x, y, w?, h? }]` or `{ moves }` | `{ moved, carried }` |
| `POST` | `.../documents/:did/board/text` | `{ text, x?, y?, w?, fontSize?, bold?, near?, side? }` | `{ id, frame }` |

- **Authorization** is the content endpoints': `WorkspaceScopeGuard`,
  `getDocumentOrThrow` (another workspace or the trash → `404`, never
  `403`), `ApiKeyWriteScopeGuard` on the four writes. A non-board document is
  a `400`, checked before Yorkie is opened.
- **Same elements as the canvas.** Stickies come from `buildStickyInit`
  (`role: 'sticky'`, author stamped unless `meta.anonymous`), sections from
  `buildSectionInit` inserted at `sectionInsertIndex`, text boxes are the text
  tool's `autofit: 'grow'` box. All live in `@wafflebase/board`'s node entry
  (`src/node.ts`), which the backend imports — so an agent's sticky and a
  person's are indistinguishable.
- **One `doc.update` of granular writes per request**: `push` / `splice` for a
  new element, a `frame` (and a connector's `start` / `end`) assignment for a
  moved one, never an array or whole-element assignment. Planning runs on a
  plain snapshot first, so a refused batch writes nothing.
- **Kinds** reported by `elements`: `sticky`, `section`, `shape`, `freeform`,
  `text`, `connector`, `image`, `group`, `table`, `chart`. `section` is the
  innermost section the element lies in, by the board's own geometric
  membership; `votes` appear only once a dot vote has ended (the UI hides open
  ballots too); `author` is omitted on an anonymous board. Hidden sections'
  contents are reported — the API is a member's view, like `content`.
- **Placement without coordinates.** A batch with no position is laid out as a
  near-square grid and put in free space: beside `near` (an element id, or
  centred on `{ x, y }`) or beside the existing content, then stepped by
  `findFreeRect` off anything it would cover. `layout: 'grid'` on a section
  does the same with the given elements and wraps the grid — the one-call
  "cluster these".
- **Moves are section-aware**, as a drag is: a moved section carries what was
  inside it (read before the move), a resized one carries nothing, and glued
  connectors' cached frames are recomputed. All-or-nothing: unknown id `404`,
  connector `400` (its frame follows its ends), locked section or anything in
  one `409`.
- **Limits**: 500 entries per batch, 10,000 characters per text, coordinates
  within ±10⁷, sizes in (0, 10⁵].
- **Board size.** `PUT .../content` does not cap a board, and every endpoint
  here walks all of it on a single-threaded server, so each one bounds its
  own work (`@wafflebase/board` `agent/membership.ts`). Past 50,000 top-level
  elements a request is a `400`. Section membership is computed from a
  uniform grid over element centres, so a section only checks the elements
  near it. The result is exact, because a member's centre always lies in its
  section. A board whose sections stack over thousands of elements can still
  force a long walk, so membership work is capped at 2,000,000 checks per
  request, also a `400`. Free-space placement marks each box once on the
  candidate lattice with a 2D difference array, O(boxes + candidates), where
  it used to test every candidate against every box.

#### 5.11 Forms

A `form` document's definition lives in its `form-<id>` Yorkie document;
publications, the response link and the submission inbox live in Postgres
(docs/design/forms/forms.md). Implemented by `src/form/`.

| Method | Route | Body | Response |
|--------|-------|------|----------|
| `GET` | `.../forms/:did` | — | `FormStatus` |
| `GET` | `.../forms/:did/definition` | — | `FormDefinition` (the draft, sanitized) |
| `PUT` | `.../forms/:did/definition` | `FormDefinition` | `FormDefinition` (as saved) |
| `POST` | `.../forms/:did/publish` | — | `FormStatus` |
| `PUT` | `.../forms/:did/live-settings` | `{ accepting?, closedMessage?, notify?, timeZone? }` | `FormStatus` |
| `PUT` | `.../forms/:did/accepting` | `{ accepting, closedMessage? }` (alias) | `FormStatus` |
| `POST` | `.../forms/:did/link` | `{ sheetId? }` | `FormStatus` |
| `GET` | `.../forms/:did/responses?offset&limit` | — | `FormResponsesPage` |
| `GET` | `/api/v1/public/forms/:publicId` | — | `PublicFormView` |
| `GET` | `/api/v1/public/forms/:publicId/slots?from&to` | — | `FormSlotCounts` |
| `POST` | `/api/v1/public/forms/:publicId/responses` | `FormSubmitRequest` | `202 FormSubmitResponse` (`{ accepted, seq, bookings? }`) |

`.../` is `/api/v1/workspaces/:wid`. Shapes are `@wafflebase/core/forms`.

- **Authorization**: the author routes use the v1 stack (write scope on
  `PUT`/`POST`). Another workspace's form, or a trashed one, is `404`; a
  non-form document is `400`. The public routes take an optional session.
  A `members` form answers `401 { code: 'sign-in-required' }` without one,
  and `404` to a non-member.
- **Definition**: every read and write goes through `form-definition.ts`,
  which rebuilds the definition from known fields and answers `400` naming
  the first bad path. `PUT` replaces the root in one `doc.update`. A form may
  have no questions until publish, which requires one.
  - A regex validation `pattern` is capped at `MAX_VALIDATION_PATTERN` (200)
    characters. The server never runs author patterns; the browser does.
  - `settings.timeZone`, when set, must be an IANA zone the server's `Intl`
    knows (`400 settings.timeZone`); an empty string means unset.
    `settings.notify` and a choice/dropdown question's `branching` are
    booleans.
  - A `datetime` question's `dateTime` range needs a real `YYYY-MM-DD` or
    `today` `start` (optional), a real `end` (optional), `HH:MM` `from`
    before `to` (`to` may be `24:00`), `step` 15, 30 or 60, and `weekdays`
    (optional) as distinct integers 0 to 6, stored sorted. A missing range
    gets the default (today, 09:00–18:00 by 30); other types drop the
    field. Publish alone also refuses an `end` before a fixed `start` and a
    fixed span that holds none of its `weekdays`; reads and `PUT` keep it.
    `capacity` (optional) is an integer from 1 to `MAX_SLOT_CAPACITY`
    (1000), else `400 ...dateTime.capacity`; `waitlist` is a boolean, kept
    only when true and `capacity` is set (dropped otherwise). Publish
    alone refuses a capacity on more than 20 questions of one form.
  - `theme.headerImage` must be an image this deployment serves:
    `/api/v1/workspaces/<this workspace>/images/<id>` or `/images/<id>`,
    root-relative or under `PUBLIC_API_URL`. The respondent page renders it
    as `<img src>`, so any other URL (another origin, `javascript:`,
    `data:`) is a `400`. `GET` drops a bad one instead of failing.
- **Publish** snapshots the draft into `FormPublication`. The first publish
  mints `publicId`; later ones bump `version` and keep it.
  `FormStatus.respondUrl` is `<FRONTEND_URL origin>/r/<publicId>`. When a
  link exists, publish also renames the tab's bound header cells to the new
  question titles.
- **Live settings** change the live form at once, without a publish:
  `accepting` (and its `closedMessage`), `notify` and `timeZone`. Each one
  given is written into the publication's stored `definition.settings`;
  `accepting` also sets `FormPublication.accepting`, which the respondent
  page and submit read. `version` stays and the questions are not re-read
  from the draft. The row is locked (`FOR UPDATE`) before the snapshot is
  rewritten, so a concurrent publish or submit serializes with it.
  - The body needs at least one field (`400`). `accepting` and `notify` are
    booleans, `closedMessage` a string of at most 10,000 characters, and
    `timeZone` an IANA zone the server's `Intl` knows, or `null` to clear
    it (UTC).
  - Before the first publish it is `409 { code: 'not-published' }`.
  - A linked tab's Timestamp header follows a zone change on the
    materializer's next apply.
  - `PUT .../accepting` is the older route, an alias with the same
    behavior.
  - The builder mirrors each change into the draft, since publish snapshots
    the settings from it.
- **Link** adds a "Form responses" tab (bold, frozen header: the Timestamp
  and one column per question). The Timestamp header reads `Timestamp` when
  the form names a `settings.timeZone` (the published one, else the
  draft's) and `Timestamp (UTC)` otherwise. It goes into `sheetId`, or into a new sheet
  "<title> (Responses)" in the form's folder. The server-written labels (sheet
  suffix, tab name, Timestamp, "Untitled question") follow the linking
  member's locale, or Korean for a Hangul title when none is set, and are
  stored as `tabs[tid].form.locale`. Columns are bound by axis id in
  the tab meta `tabs[tid].form`. New columns are widened (Timestamp 160px,
  questions 200px, in `colWidths` by 1-based column position, as the grid
  reads it) so the values are not clipped; a width the user set is never
  overwritten.
- **Responses** reads the linked tab below the header. `rowIds` holds each
  row's sheet row id, parallel to `rows`, so a client can open that row in
  the sheet; it is empty, like `rows`, with no link or a missing tab.
- **Capacity**: `FormStatus.capacity` is `{ used, budget }`, the linked
  sheet's Yorkie document size against an 8,000,000-byte working budget
  (the CSV importer's, under Yorkie's 10 MiB cap). `used` is the size
  (live + gc, data + meta, as Yorkie's cap counts it) recorded in
  `FormLink.sheetBytes` at link time and after each materializer apply, so
  a status read never attaches Yorkie. It is `null` with no link or before
  the first measurement.
- **Submit** checks, in order: size (64 KB, `413`), audience, rate limit
  (per form: 10/min per member, 60/min per IP for anonymous respondents,
  since one IP is often a whole office behind NAT; `429`), honeypot
  `website` (fake `202`, nothing stored), closed (`409 { code: 'closed' }`),
  a stale `version` (`409 { code: 'form-updated', version }`; the page
  reloads the definition and keeps answers keyed by question id), answers
  against the published version (`422 { errors }`; a `datetime` slot
  outside its range, read in the form's time zone at submission time, is
  `out-of-range`), and one response per
  member
  (`409 { code: 'already-responded' }`). `seq` is allocated under the
  publication row lock. Under the same lock, each answered `datetime`
  question with a `capacity` takes a seat (`FormSlotBooking`): confirmed
  while the slot has room, else waitlisted with the next queue position
  when the range has `waitlist`, else `409 { code: 'slot-full',
  questionId }` and nothing is stored. The `202` then carries `bookings`
  (question id → `{ status: 'confirmed' }` or `{ status: 'waitlisted',
  position }`); it is absent when no capacity question was answered. With `settings.notify`, the form's author then gets
  a `form_response` notification ([notifications.md](notifications.md));
  the honeypot's fake `202` never notifies.
- **Slots** (`GET .../public/forms/:publicId/slots?from=YYYY-MM-DD&to=YYYY-MM-DD`)
  returns booking counts for the published form's capacity questions:
  question id → slot answer (`YYYY-MM-DD HH:MM`) → `{ booked, waiting }`,
  for slots dated `from` to `to` inclusive; slots without bookings are
  omitted. Access is the public view's (members audience gated, a closed
  form still answers). `from`/`to` must be real dates, in order, spanning
  at most 31 days, else `400`. A window holding more than 20,000 slot
  groups answers `422 { code: 'too-many-slots' }` rather than a partial
  count, and the page leaves that month unlabeled.
  Reads are limited per form to 60 a minute per member or IP (`429`), on
  top of the global per-IP bucket.
- **Materializer** (`FormMaterializerService`, every 3 s) drains the inbox.
  For each sheet it takes an advisory lock, then does one attach and one
  `doc.update` for every form linked to that sheet:
  - It writes rows with `appendWorksheetRows`. Cell values come from
    `FormSubmission.display`, frozen at submit with `formatFormAnswer`
    against the version the answers were validated with. An option deleted
    before apply still shows its label. A question deleted before apply gets
    its own column at the right, headed with its frozen title.
  - A waitlisted booking's frozen queue position is appended to its slot
    in the tab's locale: `2026-12-23 14:30 (waitlist 2)`, Korean
    `2026-12-23 14:30 (대기 2번)`. Confirmed answers stay plain.
  - It writes the Timestamp as `YYYY-MM-DD HH:MM:SS` in the published
    `settings.timeZone`, or in UTC without a valid one.
  - It adds a column for each new question and re-syncs header titles,
    including the Timestamp header (`Timestamp` / `Timestamp (UTC)`) when
    the zone was set or cleared. A Timestamp header the user renamed to
    anything else is left alone.
  - It advances the tab's `lastAppliedSeq`, so a replay after a crash never
    duplicates a row.
  - It records the sheet's size on every link to it, for
    `FormStatus.capacity`.
  - It deletes submissions applied more than 30 days ago.
  - Each form gets its own batch quota (500 rows). A form whose tab is gone
    keeps its rows pending without starving the sheet's other forms. A sheet
    where nothing could apply is retried after a minute; the scan excludes
    it in the query itself.
  - A link whose form or sheet is in the trash is skipped. Its pending rows
    stay pending and apply on restore, because the 30-day sweep deletes only
    applied rows. A permanent delete cascades them away.

### 6. Module Structure

```
packages/backend/src/
  api-key/
    api-key.module.ts
    api-key.service.ts
    api-key.controller.ts
    api-key.strategy.ts
    api-key-auth.guard.ts
    combined-auth.guard.ts
  yorkie/
    yorkie.module.ts
    yorkie.service.ts
    yorkie.types.ts
  api/
    v1/
      api-v1.module.ts
      documents.controller.ts
      tabs.controller.ts
      cells.controller.ts
      worksheet-structure.controller.ts
      docs-content.controller.ts
      board.controller.ts
      images.controller.ts
      files.controller.ts
      workspace-scope.guard.ts
      api-key-write-scope.guard.ts
```

Registered in the root application module: `ApiKeyModule`,
`YorkieModule`, `ApiV1Module`.

### 7. CLI Auth Endpoints

The CLI uses three endpoints in addition to the standard
GitHub OAuth flow. Full design in [cli.md](cli.md) "Login flow"; the
backend surface is:

- **`GET /auth/github?mode=cli&port=<port>&nonce=<hex>`** — extends the
  existing endpoint to carry CLI parameters through OAuth `state`. It is
  unauthenticated and takes the loopback port off the query string, so
  it is answered first with a **confirmation page**
  (`CliLoginConfirmMiddleware`, `X-Frame-Options: DENY`): its Continue
  link carries a one-time secret that also went out as an httpOnly
  `__Host-wafflebase_cli_confirm` cookie (`__Host-` so a sibling
  subdomain cannot write one of its own; unprefixed only outside
  production, where `Secure` is unavailable), and only a matching pair
  proceeds to GitHub. Without that click, a page the victim visits could navigate
  them here and have the backend mint a code **for the victim**
  addressed at a port the attacker chose; the loopback nonce cannot
  cover that, because the attacker picks the nonce.

  Once confirmed, the backend generates a state token (random 32 bytes,
  TTL 5 minutes, in-memory map) and forwards it to GitHub as `state`;
  `mode`, `port` and `nonce` are stored against it, never put in the URL.
  `nonce` is the CLI's per-attempt secret and is accepted only as
  `[0-9a-f]{32,128}`, so nothing that could smuggle another query
  parameter into the loopback redirect gets through. It is optional:
  omitted (or malformed), the login still completes, but with no
  binding for the CLI to verify.
- **`GET /auth/github/callback`** — requires a `state` on **every**
  path; a callback without one is never a sign-in. It is refused with a
  redirect to `FRONTEND_URL/login?error=oauth_state`, not a 400: losing
  the state needs no attacker (the cookie lives ten minutes, and a
  second login tab overwrites the first tab's), so the refusal has to
  land the user on a page they can retry from rather than as backend
  JSON on the backend's own origin. Refusing and returning them
  somewhere useful are independent — no session is issued either way.
  See [backend.md](backend.md) for the full callback contract. A browser
  login carries `web.<sha256(secret)>`, whose secret lives in a
  short-lived httpOnly `__Host-wafflebase_oauth_state` cookie (double
  submit,
  compared in constant time and cleared on use) — no server-side map, so
  it survives restarts and spans replicas, which is what an in-memory
  store could not do. Otherwise the state is a CLI token: when the
  consumed state has
  `mode === 'cli'`, generates a short-lived authorization code (random,
  TTL 60 seconds, same in-memory map), redirects to
  `http://127.0.0.1:<port>/callback?code=<auth-code>&state=<nonce>`.
  `port` must be `1024–65535`; the redirect host is always `127.0.0.1`
  (hard-coded). The `state` fragment is the CLI's own nonce echoed back
  and is omitted when the authorization carried none.

  Echoing the nonce is a **backend contract**: the CLI accepts a `code`
  only from a callback carrying it, so a CLI at this version or later
  needs a backend at this version or later. Against an older backend
  the CLI does not hang silently — it reports the refusal ("the
  redirect carried no `state` … the server is likely older than this
  CLI") on stderr as it happens and repeats it in the timeout error.
- **`POST /auth/cli/exchange`** — accepts `{ code, verifier }`, looks the
  code up, validates TTL, deletes it (single-use on *any* attempt),
  checks `sha256(verifier)` against the challenge registered when the
  login started, and returns `{ accessToken, refreshToken }`.

  The `verifier` is required, and it is what keeps the code from being a
  bearer credential: the code reaches the CLI as a plaintext query string
  on a `http://127.0.0.1:<port>/callback` navigation, at a port taken off
  the start URL, so anything that observes that hop would otherwise hold
  a full unauthenticated path to access **and** refresh JWTs. The
  verifier is 32 random bytes the CLI keeps in memory and sends only in
  this POST body; only its SHA-256 travels through the browser
  (`?challenge=`, PKCE S256). A CLI login that registered no challenge is
  refused at the callback rather than issued a weaker code, so the pair
  is a **backend + CLI contract** in both directions.
- **`GET /auth/github?mode=desktop&…`** and
  **`POST /auth/desktop/session`** — the desktop app's sign-in, which
  reuses the start and callback above unchanged under `mode=desktop`
  (confirmation page worded for the desktop app) and redeems the code
  differently: its bundled handoff page form-POSTs `code`, `verifier` to
  `/auth/desktop/session`, which sets the session cookies on that webview
  and answers `303 FRONTEND_URL` (a failed redemption is `303
  FRONTEND_URL/login?error=desktop_session`). Codes record their mode, so
  `cli/exchange` refuses a desktop code and `desktop/session` a CLI code,
  each as an invalid code. The session endpoint answers `403`, before
  touching the code, unless `Origin` is `tauri://localhost` or
  `http://tauri.localhost`. An optional `returnTo` is re-validated with
  `safeReturnPath` and appended to the redirect. `GET
  /auth/providers` reports `desktop: { github, google }`. Design and
  rationale in [desktop-app.md](desktop-app.md) §3; endpoint detail in
  [backend.md](backend.md).
- **`POST /auth/refresh`** — body fallback added: if there is no
  `wafflebase_refresh` cookie, the controller reads
  `{ refreshToken }` from the body and returns
  `{ accessToken, refreshToken }` as JSON instead of setting cookies.

Tokens are NOT passed as URL query parameters. The short-lived code is
exchanged server-to-server.

## Risks and Mitigation

| Risk | Mitigation |
|------|------------|
| Yorkie SDK may behave differently in Node.js vs browser | Verify with a spike; the SDK uses gRPC-web which works in Node.js. Fall back to direct gRPC if needed. |
| Attach/detach per request adds latency | Acceptable for v1. A connection pool with LRU eviction can be added later if latency becomes a problem. |
| Concurrent API writes and live user edits | Yorkie CRDT handles conflict-free merging by design. Document this for API consumers. |
| API key leakage | Store only SHA-256 hashes. Show raw key once at creation. Support revocation and optional expiration. |
| `SpreadsheetDocument` / `Document` type duplication (backend) | Keep a backend-local copy. Long-term, move shared types to `@wafflebase/sheets` / `@wafflebase/docs`. |
| `PUT /content` race with live collaborators (lost work) | The CLI marks the `--replace` path `safety: destructive` and forces confirmation. A future iteration may add an optimistic `lastSeq` check. |
| Yorkie key prefix for word-processor docs differs from `doc-<id>` | The frontend convention is the source of truth; the backend service is the only adjustment point if it changes. |
| Open redirect via CLI port parameter | `port` is range-validated; the redirect host is hard-coded to `127.0.0.1`. |
| OAuth state forgery (CSRF) | Backend generates a random 32-byte state token per OAuth request, stores it in a 5-minute in-memory map, and consumes it on callback (single-use; an unknown or expired token is a 400, never a fall-through to the web flow). |
| Login CSRF on the CLI loopback callback | The port space is small enough for a page the user visits to scan, so a `code` alone is not trusted: the CLI mints a per-attempt nonce, the backend echoes it as the loopback `state`, and the CLI compares it in constant time. A callback without it is refused, reported, and never ends the wait — the genuine redirect can still arrive. |
| DNS rebinding onto the CLI loopback listener | The listener answers only `GET /callback`, and only for a `Host` that is a loopback literal (`127.0.0.1` / `localhost` / `[::1]`) on its own port. A name an attacker controls that resolves to `127.0.0.1` reaches the listener while the browser treats it as same-origin, and carries that name in `Host`; refusing it keeps such a request from reaching the nonce check at all. Defence in depth behind the nonce, which remains what makes a callback trustworthy. |
| Login CSRF on the **web** callback | Browser logins carry a double-submit `state`: the secret is a short-lived httpOnly `__Host-wafflebase_oauth_state` cookie (the prefix is what stops a sibling subdomain from tossing a cookie of its own choosing and restoring the attack; unprefixed only outside production, where `Secure` is unavailable), its SHA-256 goes to GitHub as `state`, and the callback accepts only a matching pair (constant-time, single-use). The hash — not the secret — travels through referrers and logs, so a leaked `state` cannot be replayed without the cookie. Being a cookie rather than a store, it survives restarts and spans replicas. A callback with no `state`, a mismatched one, or a repeated `?state=` issues no session and returns the browser to `FRONTEND_URL/login?error=oauth_state` — losing the cookie needs no attacker (it lives ten minutes, and a second login tab overwrites the first tab's), so the refusal has to land on a page the user can retry from rather than as backend JSON on the backend's own origin. |
| CSRF into a CLI login (`?mode=cli&port=…`) | The endpoint is unauthenticated and the port comes off the query string, so a bare navigation is not enough: the backend answers with a confirmation page and only its Continue link — a one-time secret paired with an httpOnly cookie, framing blocked by `X-Frame-Options: DENY` — starts the OAuth redirect. `GitHubAuthGuard` mints CLI state only for a request the middleware confirmed, so an unwired gate degrades to a browser login instead of failing open. |
| Login secrets in access logs | The `req` serializer replaces the query string of any `/auth` URL with `?<redacted>`. `/auth` query strings carry single-use login material — the CLI's `nonce` and `challenge` outbound, GitHub's `code` and `state` inbound — and every 4xx there is logged at `warn`, so an unredacted line would park a replayable login in the access log. Other paths keep their query, which is what distinguishes two calls. |
| Authorization-code injection at the CLI's loopback port (RFC 8252 §8.9) | The CLI's `nonce` is echoed back as `state` and compared constant-time before any code is redeemed, so a code pushed at the guessable port is refused. `--allow-unbound-callback` is the one documented downgrade, and it is the operator's explicit choice. |
| A CLI login another *site* navigated the browser into | `GitHubAuthGuard` refuses `Sec-Fetch-Site: cross-site` on `?mode=cli` (and `?mode=desktop`) with a `400` before any state is minted — but `CliLoginConfirmMiddleware` answers an unconfirmed start with its page first, so in practice the check sees only the request after the confirmation click (see the Risks table in [desktop-app.md](desktop-app.md)); `none` (the CLI's OS opener), `same-origin` (the confirmation click), `same-site`, and a client that sends no such header are served. Neither state mechanism covers this direction on its own — the navigation carrying the attack is also the one that mints the state and sets its cookie. The check is deliberately not applied to browser logins: the login link points at `VITE_BACKEND_API_URL` from the frontend origin, which is `cross-site` on any split-domain deployment, and the double-submit state cookie (set and read on the backend's own origin) already covers that flow. |
| Login CSRF through `POST /auth/desktop/session` | The endpoint signs in the browser that posts, so a page could auto-submit an attacker's own desktop code and verifier and sign the visitor into the attacker's account. It answers `403` unless `Origin` is one of the Tauri webview origins, checked before the code is touched; `null` and a missing header are refused. See [desktop-app.md](desktop-app.md) §3. |
| A CLI authorization code observed on the plaintext loopback hop | The code is proof-of-possession, not bearer: `login` registers `sha256(verifier)` as `?challenge=` and `POST /auth/cli/exchange` requires `{ code, verifier }`. The verifier never leaves the CLI process, and a login that registered no challenge is refused at the callback rather than issued a weaker code. |
