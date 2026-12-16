---
title: frontend
target-version: 0.2.0
---

# Frontend Package

## Summary

The frontend is a React 19 single-page application built with Vite. It
provides the user-facing spreadsheet interface by mounting the
`@wafflebase/sheets` Canvas engine inside a React component and connecting it
to a Yorkie CRDT document for real-time collaboration. It also handles
authentication (GitHub OAuth via the backend), document management, and
presence (showing other users' active cells).

### Goals

- Provide a responsive spreadsheet UI backed by the `@wafflebase/sheets` engine.
- Enable real-time collaboration via Yorkie CRDT with live presence indicators.
- Handle the full auth lifecycle (login, session verification, logout).
- Support light, dark, and system-detected themes.

### Non-Goals

- Offline support — the app requires a connection to the Yorkie server and
  backend API.
- Server-side rendering — the app is a client-only SPA.

## Proposal Details

### App Architecture

#### Routing

React Router 7.5 with route guards:

```mermaid
flowchart TD
  BR["BrowserRouter (basename from VITE_FRONTEND_BASENAME)"]
  BR --> HOME["/ → HomeOrRedirect (landing or redirect)"]
  BR --> PUB["PublicRoute"]
  BR --> SHARED["/shared/:token → SharedDocument"]
  BR --> PRI["PrivateRoute"]
  PUB --> LOGIN["/login → Login"]
  PRI --> LAYOUT["Layout (sidebar + header)"]
  PRI --> DETAIL["/s|/d|/p|/f|/n|/b/:id → per-type detail"]
  LAYOUT --> DOCS["/documents → Documents"]
  LAYOUT --> WS["/w/:workspaceId → WorkspaceDocuments"]
  LAYOUT --> SET["/settings → Settings"]
```

- **HomeOrRedirect** — `/` renders the marketing landing page for anonymous
  visitors and redirects authenticated users into the app.
- **PublicRoute** — Redirects to `/` if already authenticated.
- **PrivateRoute** — Calls `fetchMe()` to verify the JWT cookie. Wraps
  children in `YorkieProvider`. Redirects to `/login` on failure.
- Documents are organized into workspaces (`/w/:workspaceId`) and arbitrary-depth
  folders; there are also top-level `/shared/:token`, `/invite/:token`,
  workspace analytics/settings, and `/harness/*` routes. Data sources are
  managed in a workspace-settings section; `/w/:workspaceId/datasources`
  redirects to `/w/:workspaceId/settings#datasources` and the workspace-less
  `/datasources` to `/`.
- Route components are code-split, so the login, list, settings, and
  document-detail pages are separate chunks. They are loaded through
  `lazyWithRetry`, not bare `React.lazy` — see below.

#### Code splitting and chunk-load recovery

Every route, and every heavy panel inside an editor, is a dynamic `import()`.
That makes a failed chunk fetch a first-class failure mode rather than an
exotic one, and the app had no answer for it: Sentry `WAFFLEBASE-2` was a
mobile session on `/w/jiyu` whose `TypeError: Importing a module script failed.`
reached the root error boundary and replaced the page with a crash screen.

It was **not** a stale deploy, and that was checked rather than assumed: the
two `gh-pages` manifests bracketing the failure differ in 4 of 363 entries, all
of them VitePress docs-site assets, so all 285 application chunks were
byte-identical across the deploy and everything the user's `index.html` named
was still being served. `publish-ghpage.yml` also retains `KEEP_COUNT=3`
deployments' assets. What was left is a transient fetch failure on a mobile
connection.

Two pieces answer it, both in `packages/frontend/src`:

- **`lib/lazy-with-retry.ts`** — `lazyWithRetry()` is a drop-in for
  `React.lazy` used at every call site. It retries the import once, then
  reloads the document, then rethrows. Only the four known loader messages
  (`lib/chunk-load-error.ts`) trigger any of it; a module that loaded and then
  threw is a real bug and reaches a boundary on its first throw. Every guard in
  `canReload` fails toward *not* reloading: offline, a `sessionStorage` stamp
  that cannot be written, a stamp inside the 10-minute rate-limit window, and
  unsaved work all decline it.
- **`components/chunk-boundary.tsx`** — `ChunkBoundary` replaces `Suspense` at
  the lazy mounts *inside* a document. There is one `ErrorBoundary` in this app
  and it is at the root, so without this a side panel that would not download
  unmounted the whole editor. A contained failure renders nothing and raises a
  toast; anything that is not a chunk-load error is rethrown to the root
  boundary unchanged.

The reload defers to unsaved work because it is a reload *this app* initiates:
`beforeunload` does not reliably fire for it, and iOS ignores it regardless.
`lib/unsaved-work.ts` is the registry both the sync chip and the upload queue
report into; see [sync-status.md](sync-status.md).

#### Offline app shell

A production build writes a service worker, dist/sw.js, so the app's own UI
opens with no network: the desktop app launched on a plane, or a tab reopened
while the server is down. It caches the app, never the data. Signed-in pages
still need the server, and saying so honestly is half of the feature. The
desktop app is the main reason for it
([desktop-app.md](desktop-app.md) § Offline boot), and for now the only place
it is registered (below).

| Request | Handling |
|---------|----------|
| Navigation, same origin | Network first, whatever the status. A navigation that gets no response, or none within 2 s while a cached shell exists, is answered with the cached `index.html`. The 2 s bound matters for a stalled connection (a TLS handshake that never completes), which would otherwise wait for the browser's own timeout, and for the desktop shell, which gives a cached app 3 s to start loading ([desktop-app.md](desktop-app.md) §2) |
| `assets/*` (Vite's content-hashed output) | Cache first. The boot set is precached at install; any other chunk is cached the first time the app loads it, best effort: a full storage quota serves the chunk uncached rather than failing it |
| `/docs`, `/auth/`, `/api/`, `/internal/` on the same origin | Untouched. `/docs` is the VitePress site; the rest are backend routes on a deployment that serves the API from the frontend's origin, so no sign-in redirect or cookie-setting response ever runs through the worker |
| Other origins (API, Yorkie, fonts), non-GET, unhashed root files | Untouched |

The pieces, in `packages/frontend`:

- **`service-worker/sw.js`** — the worker, plain JavaScript with no imports,
  so the tests run the file that ships (`tests/service-worker/sw.test.ts`, in a
  VM with an in-memory Cache Storage).
- **`service-worker/plugin.ts`** — a Vite plugin that, at `writeBundle`, fills
  `sw.js`'s manifest token: a version (a hash of `index.html` and every asset
  name), the **boot set** (the entry chunk's static import closure and its CSS,
  which is what `index.html` loads before first render, plus the same closure
  for `PrivateRoute`, the one lazy chunk every signed-in route needs before it
  can show anything), and the list of all hashed assets.
- **`src/lib/service-worker.ts`** — registers /sw.js after `load`, in
  production builds only, with `updateViaCache: "none"`.

**No stale build.** This is what most often goes wrong with app-shell
workers, so the design rules it out instead of managing it. Navigations are
network-first, so a reachable server's `index.html` always wins and a deploy
reaches the user on their next load, as it does without a worker. The cached
shell is only ever an offline fallback. A new deploy changes `sw.js`'s bytes
(the version), and `updateViaCache: "none"` makes the browser's update check
bypass the ten-minute `max-age` GitHub Pages serves it with. The new worker
precaches the new shell, calls `skipWaiting`, and on activate deletes the old
shell cache and every cached chunk not in its asset list. Taking over a page
from the previous build is safe because that page's lazy chunks miss the new
cache and go to the network, which still serves them: `publish-ghpage.yml`
keeps three deployments of assets. An install that cannot download its boot
set fails as a whole, and the previous worker stays. So does one whose
fetched `index.html` names an asset outside this worker's build: a deploy that
lands between downloading `sw.js` and fetching the shell would otherwise pair
a new shell with the old build's chunks, and that shell could not start
offline.

**What a user sees offline.** The session check (`fetchMe`,
`fetchMeOptional`) used to read "no response" as "signed out", so a network
drop sent a signed-in user to `/login`. They now throw
`BackendUnreachableError` when `fetch` itself rejects, and `PrivateRoute` and
`PublicRoute` render `components/offline-screen.tsx` in that case: "You're
offline", a sentence saying the documents are on the server, and Try again. It
also retries on the browser's `online` event. The URL is kept, so the route
the user asked for opens once the server answers. The screen claims nothing
is available offline, because nothing is yet. A route outside both guards (the
marketing page, `/shared/:token`) behaves as before.

**Desktop app only, for now.** The worker is registered only where the
desktop shell has marked the page: the shell injects
`window.__WAFFLEBASE_DESKTOP__` into every page before its scripts run, and
`isDesktopShell()` (`src/lib/service-worker.ts`) reads it. In a browser the app
registers nothing and unregisters any worker found, so turning it on for the
web later is a one-line change with nothing to clean up. It started on the
desktop because that is where launching offline is the common case, and a
browser tab's cache behaviour across every deployment is the larger blast
radius to take on second. The marker is a capability flag, not an identity: a
page that sets it on itself in a browser only gets the offline worker. The
route guards' offline screen (above) is not gated: a network blip on the web
no longer signs anyone out either.

**Turning it off.** `VITE_SERVICE_WORKER=off` at build time writes no `sw.js`,
and the app then unregisters any worker an earlier build installed. Not
writing the file alone would not be enough: an installed worker outlives the
build that installed it, and an update check that gets a 404 leaves it in
place.

**What it costs.** One extra download of the boot set at install, after the
page's `load` event and mostly from the HTTP cache. Cache Storage grows by the
chunks a user actually opens, and is pruned to the current build on every
update. The browser-test lanes run on the Vite dev server, where nothing
registers, so Playwright's request routing is unaffected.

#### Provider Hierarchy

```
StrictMode (wraps App in main.tsx)
└── ThemeProvider (light / dark / system)
    └── TooltipProvider
        └── QueryClientProvider (TanStack React Query)
            └── BrowserRouter
                └── PrivateRoute
                    └── YorkieProvider (Yorkie client connection)
                        └── DocumentProvider (per-document CRDT)
                            └── Page components
```

### Sheet Integration

`SheetView` (`packages/frontend/src/app/spreadsheet/sheet-view.tsx`) is the bridge between
React and the `@wafflebase/sheets` engine:

1. On mount, it calls `initialize(containerDiv, { theme, store })` where
   `store` is a `YorkieStore` wrapping the current Yorkie document.
2. Subscribes to `doc.subscribe("remote-change")` and coalesces cross-sheet
   recalculation to animation frames so bursty updates do not trigger
   redundant recalculations. The sheet engine recalculates from cross-sheet
   formula roots only, and skips no-op formula writes.
3. Subscribes to `doc.subscribe("presence")` and coalesces overlay redraws
   to animation frames so rapid presence updates do not flood rerenders.
4. On unmount, calls `spreadsheet.cleanup()` to remove event listeners and
   DOM elements.
5. Fill handle drag is handled inside `Worksheet`/`Overlay`: the bottom-right
   handle on a cell selection (or merged active cell bounds when no explicit
   range exists) shows a crosshair cursor, previews the expanded fill range
   (constrained to a single axis — vertical or horizontal) with a dashed
   border, and commits `Sheet.autofill(...)` on mouseup. The handle's hit
   area reaches into the neighbouring cells, so the target follows the
   handle's corner rather than the cell under the pointer, and the fill only
   engages once the pointer travels `CellDragThreshold` (4px,
   `view/cell-drag-move.ts`); a click on the handle fills nothing. Only the
   primary button starts it, and a right-click on the border or handle keeps
   the selection — `SheetContextMenu` asks `Spreadsheet.isOnSelectionEdge`
   before re-selecting the cell under the pointer.
6. On mobile viewports, `useMobileSheetGestures` adds one-finger drag panning
   (`spreadsheet.panBy(...)`) and double-tap-to-edit
   (`spreadsheet.handleMobileDoubleTap(...)`) on the canvas container.

`FormattingToolbar` includes a function browser trigger (`fx`) that calls
`spreadsheet.toggleFunctionBrowser()`, so function discovery lives in the
frontend toolbar rather than the engine's formula bar. The `More format` menu
shows common US-format examples first, then appends current system-locale
entries for locale currency and locale date (such as KRW/date for `ko-KR`).
The toolbar also includes a `Borders` dropdown that applies border presets
(`all`, `outer`, `inner`, directional sides, `clear`) via
`spreadsheet.applyBorders(...)`. On mobile, the toolbar uses a compact set of
inline actions (undo/redo, text style, colors, merge) and moves advanced
format/alignment/border/function actions into a trailing overflow menu.
It also exposes `Paint format`, which copies the active cell's effective style
and applies it once to the next range selected with the mouse. While dragging
the target range, the source cell is highlighted as a visual indicator.
When the source cell is effectively default-styled, paint format applies a
default-style reset to the target range instead of a no-op/alert.
It also exposes `Conditional formatting` (`CF`), which opens a right-side
rules panel (same layout pattern as chart editor). Rules are applied to an A1
range and persisted through the sheet engine/store APIs.
It also exposes `Insert chart`, which creates a floating chart object from the
current cell selection. Five chart types are supported: bar, line, area, pie,
and scatter. Charts are rendered by type-specific renderer components selected
through a chart registry. The right-side chart editor panel has two tabs:
`Setup` (chart type, data range, axis, series columns) and `Customize` (title,
legend position, gridlines, color palette). Pie charts enforce single-series
selection, and labels are adapted per chart category (e.g. "Label column"
instead of "X-axis" for pie). Chart series colors support three palettes
(theme default, warm, cool). Chart overlay/editor UI is lazy-loaded, and chart
overlay render-version tracking is enabled only when the current tab actually
has charts.

A `didMount` ref guards against React 19 StrictMode double-mounting in
development.

### Yorkie Integration

#### Document Shape

Each spreadsheet document is stored as a Yorkie CRDT document with a multi-tab
structure:

```typescript
type TabType = 'sheet' | 'datasource';

type TabMeta = {
  id: string;           // e.g., "tab-1"
  name: string;         // Case-insensitive unique tab name (trimmed)
  type: TabType;
  datasourceId?: string; // Backend DataSource ID (datasource tabs only)
  query?: string;        // SQL query (datasource tabs only)
};

type SheetChart = {
  id: string;
  type: 'bar' | 'line' | 'area' | 'pie' | 'scatter';
  title?: string;
  sourceTabId: string;   // tab that provides chart data
  sourceRange: string;   // A1 range (e.g. "A1:C20")
  xAxisColumn?: string;  // absolute column name (e.g. "A")
  seriesColumns?: string[]; // absolute column names (e.g. ["B", "C"])
  anchor: Sref;          // top-left anchor cell in current sheet
  offsetX: number;       // px offset from anchor cell left
  offsetY: number;       // px offset from anchor cell top
  width: number;         // px
  height: number;        // px
  legendPosition?: 'top' | 'bottom' | 'right' | 'left' | 'none';
  showGridlines?: boolean;
  colorPalette?: string;
};

type WorksheetFilterState = {
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
  columns: {
    [key: string]: {
      op:
        | 'contains'
        | 'notContains'
        | 'equals'
        | 'notEquals'
        | 'isEmpty'
        | 'isNotEmpty'
        | 'in';
      value?: string;
      values?: string[];
    };
  };
  hiddenRows: number[];
};

type ConditionalFormatRule = {
  id: string;
  range: [{ r: number; c: number }, { r: number; c: number }];
  op:
    | 'isEmpty'
    | 'isNotEmpty'
    | 'textContains'
    | 'greaterThan'
    | 'between'
    | 'dateBefore'
    | 'dateAfter';
  value?: string;
  value2?: string;
  style: {
    b?: boolean;
    i?: boolean;
    u?: boolean;
    tc?: string;
    bg?: string;
  };
};

type Worksheet = {
  cells: { [stableCellKey: string]: Cell };
  rowOrder: string[];
  colOrder: string[];
  nextRowId: number;
  nextColId: number;
  rowHeights: { [index: string]: number };
  colWidths: { [index: string]: number };
  colStyles: { [index: string]: CellStyle };
  rowStyles: { [index: string]: CellStyle };
  sheetStyle?: CellStyle;
  rangeStyles?: RangeStylePatch[];
  conditionalFormats?: ConditionalFormatRule[];
  merges?: { [anchor: Sref]: { rs: number; cs: number } };
  filter?: WorksheetFilterState;
  hiddenRows?: number[];
  hiddenColumns?: number[];
  charts?: { [id: string]: SheetChart };
  frozenRows: number;
  frozenCols: number;
  pivotTable?: PivotTableDefinition;
};

type SpreadsheetDocument = {
  tabs: { [id: string]: TabMeta };
  tabOrder: string[];
  sheets: { [tabId: string]: Worksheet };
};
```

`cells` is keyed by stable row/column ids (`rowId|colId`) rather than visible
`A1` coordinates. `rowOrder` and `colOrder` map those stable ids back to the
current visual order, which lets concurrent row/column inserts preserve
logical cell identity instead of bulk-rewriting `A1` keys.

Tab metadata and sheet data are synced via Yorkie. Datasource query results
are fetched from the backend on demand and displayed using `ReadOnlyStore`.
Chart objects are stored in each worksheet and rendered as floating DOM cards
above the sheet canvas. Chart geometry and editor fields are updated through
`doc.update()` so chart edits are collaborative in real time. Rendering is
clipped to the unfrozen scrollable quadrant, so charts are hidden underneath
frozen rows/columns. Chart anchor layout also uses scrollable-quadrant
coordinates, so charts continue moving with scroll even if their anchor refs
fall inside frozen rows/columns.

New documents are created directly in this canonical shape. Runtime support
for the older flat `root.sheet` format has been removed. For the full
collaboration data model and structural concurrency rationale, see
[collaboration.md](sheets/collaboration.md).

#### YorkieStore

`YorkieStore` (`packages/frontend/src/app/spreadsheet/yorkie-store.ts`) implements the `Store`
interface from `@wafflebase/sheets`. It accepts a `tabId` parameter and scopes
all reads/writes to `root.sheets[tabId]`. Each store method maps to a Yorkie
`doc.update()` call that mutates the CRDT document:

| Store method | Yorkie operation |
|-------------|-----------------|
| `set(ref, cell)` | Write through shared worksheet helpers into `root.sheets[tabId].cells` |
| `get(ref)` | Read through shared worksheet helpers (`cells` + `rowOrder` + `colOrder`) |
| `delete(ref)` | Delete through shared worksheet helpers |
| `deleteRange(range)` | Use CellIndex to find cells in range, delete in single `doc.update()` |
| `setGrid(grid)` | Batch write through worksheet helpers |
| `getGrid(range)` | Use CellIndex to iterate only populated cells in range |
| `findEdge(ref, direction, dimension)` | Delegate to `findEdgeWithIndex` using CellIndex |
| `shiftCells(axis, index, count)` | Mutate `rowOrder`/`colOrder` through `packages/sheets/src/model/workbook/worksheet-axis.ts`, then rewrite formulas, indexed metadata, merges, and chart anchors through `packages/sheets/src/model/workbook/worksheet-structure.ts` |
| `moveCells(axis, src, count, dst)` | Same helper split as `shiftCells`, but with move semantics |
| `setDimensionSize(axis, index, size)` | Write to `root.rowHeights` or `root.colWidths` |
| `clearDimensionSize(axis, index)` | Delete the key from `root.rowHeights` or `root.colWidths`, returning the row or column to its automatic size |
| `getDimensionSizes(axis)` | Read from `root.rowHeights` or `root.colWidths` |
| `addRangeStyle(patch)` | Append to `root.sheets[tabId].rangeStyles` |
| `setRangeStyles(patches)` | Replace/delete `root.sheets[tabId].rangeStyles` |
| `getRangeStyles()` | Read `root.sheets[tabId].rangeStyles` (fallback `[]`) |
| `setConditionalFormats(rules)` | Replace/delete `root.sheets[tabId].conditionalFormats` |
| `getConditionalFormats()` | Read `root.sheets[tabId].conditionalFormats` (fallback `[]`) |
| `setMerge(anchor, span)` | Write to `root.sheets[tabId].merges[anchorSref]` |
| `deleteMerge(anchor)` | Delete `root.sheets[tabId].merges[anchorSref]` |
| `getMerges()` | Read all merge anchors from `root.sheets[tabId].merges` |
| `setFilterState(state)` | Write/delete `root.sheets[tabId].filter` |
| `getFilterState()` | Read `root.sheets[tabId].filter` |
| `updateActiveCell(ref)` | `doc.update((_, presence) => presence.set({ activeCell, activeTabId }))` |
| `getPresences()` | `doc.getPresences()` filtered to other clients in the same `activeTabId` |

All mutations go through `doc.update()`, which automatically syncs to the
Yorkie server and broadcasts to all connected peers.

Cell payloads are normalized before persistence. `YorkieStore` drops default
empty values (`v: ""`) and empty style/formula fields; if a cell has no
remaining meaningful payload, it is removed from `cells` instead of stored.
Range-style patches are stored separately in optional `rangeStyles`; documents
without that field remain valid and are treated as having no patches.

The current ownership split is:

- `@wafflebase/sheets` owns generic worksheet document types, cell read/write
  helpers, and pure remap helpers.
- frontend Yorkie helpers own CRDT-specific axis mutation and post-structure
  orchestration.

**Batch transactions** — YorkieStore implements `beginBatch()` / `endBatch()`
to group multiple mutations into a single `doc.update()` call, creating one
undo step. Cell mutations are buffered in an overlay `Map<Sref, Cell | null>`
that also serves as a read-through cache for intermediate reads during formula
recalculation. Non-cell mutations (styles, dimensions, freeze pane) are
buffered as deferred functions. See
[batch-transactions.md](sheets/batch-transactions.md) for the full design.

#### CellIndex (Dirty Flag + Lazy Rebuild)

YorkieStore maintains a `CellIndex` (from `@wafflebase/sheets`) for efficient
range queries and Ctrl+Arrow navigation. Because remote peers can modify the
document at any time, YorkieStore uses a lazy rebuild strategy:

1. **Constructor** subscribes to `doc.subscribe()` — on `"remote-change"`
   events, sets `dirty = true`.
2. **`ensureIndex()`** — Called before any query that uses the index
   (`getGrid`, `deleteRange`, `findEdge`). If dirty, rebuilds the index from
   worksheet keys and clears the flag. If Yorkie proxy key enumeration throws
   duplicate-key `ownKeys` errors, YorkieStore falls back to
   `toJSON()` + `JSON.parse(...)` snapshot enumeration so rendering
   and navigation stay stable.
3. **Local mutations** (`set`, `delete`, `setGrid`) update the index
   incrementally with a `if (!this.dirty)` guard — skip incremental update
   if the index is already stale.
4. **Bulk operations** (`shiftCells`, `moveCells`) set `dirty = true` at the
   end after order-list and metadata remapping.

### Presence System

Presence tracks which cell each connected user is viewing:

```mermaid
flowchart LR
  A["User moves cursor"] --> B["Sheet.setActiveCell()"]
  B --> C["YorkieStore.updateActiveCell()"]
  C --> D["doc.update presence"]
  D --> E["Yorkie server broadcasts"]
  E --> F["Remote peers receive presence event"]
  F --> G["SheetView re-renders overlay"]
  G --> H["Overlay draws colored cursor borders"]
```

**UserPresence type:**

```typescript
type UserPresence = {
  selection?: SelectionPresence; // primary field: axis-ID range for cursors
  activeCell?: Sref;   // always-emitted Sref; drives avatar jump, e.g. "C5"
  activeTabId?: string; // current tab id, e.g. "tab-1"
} & User;              // spreads id, authProvider, username, email, photo
```

The primary presence field is `selection` (a `SelectionPresence` range from
`@wafflebase/sheets`), which carries the axis-ID-stable anchor used to render
peer cursor overlays. `activeCell` is always emitted alongside it as a plain
`Sref`: it drives avatar jump navigation (below) and lets peer cursors render
even when `selection` has no axis anchor (e.g. after Cmd+Down on an empty
sheet). `UserPresence` extends the full `User` type rather than duplicating the
profile fields.

The `UserPresence` component (`packages/frontend/src/components/user-presence.tsx`) displays up
to 4 user avatars in the header. It uses the `usePresences()` hook from
`@yorkie-js/react` to reactively track connected users, and each avatar is
clickable to jump the local sheet selection to that peer's `activeCell`.
The current user's own avatar is intentionally non-clickable.
Presence entries are keyed by Yorkie `clientID` (not username), so multiple
anonymous users are shown as separate avatars instead of collapsing into one.
When there are more than 4 users, the component shows a `+N` overflow button
with a dropdown list of the remaining users (including jump actions where
available).

`DocumentDetail` wires this through a lightweight request object
(`{ activeCell, targetTabId, requestId }`) passed to `SheetView`, and
`SheetView` consumes it by calling
`spreadsheet.focusCell(parseRef(activeCell))` once per request on the matching
tab.

The `usePresenceUpdater` hook syncs the current user's profile information
(username, email, photo) into the Yorkie presence when the document or user
data changes.

#### Live document title

The document title lives in Postgres, not in the CRDT, so a rename reaches no
peer on its own. `useDocumentRename` (`src/hooks/use-document-rename.ts`)
is the header's `onRename` in every editor layout (sheets, docs, slides,
notes, board) and closes that gap over presence: after `PATCH
/documents/:id` succeeds the renamer refreshes its own cache, then writes a
fresh `titleRev` into its presence (best-effort; a rename made before attach
is announced once the document arrives), and each peer that sees a
`titleRev` it has not recorded for that client refetches `["document", id]`.
It listens on the `presence` topic, not `others`, because the peers present
when the watch stream opens — after attach and after every reconnect — arrive
as one `initialized` event that `others` filters out. "Not recorded" includes
those and `watched`, so a rename announced while a peer was attaching or
reconnecting still lands; a
fresh joiner carries no `titleRev`, so ordinary joins cost nothing. The value
is peer-written, so refetches are coalesced to one per
`TITLE_REFETCH_COOLDOWN_MS` (2s).

A rename committed on the way out — blurring the title input by clicking a nav
link — resolves after the layout and its `DocumentProvider` have unmounted,
and the provider detaches the document on unmount. A presence write on a
detached document is a local change nothing will ever sync, so that rename can
never be *confirmed*: capturing the document handle before the `await` fixes
the reference, not the detach. So a second field, `titleRevPending`, is
written **before** the request, while the document is certainly still
attached, and a peer that sees one without the matching `titleRev` re-reads
the row after `TITLE_REFETCH_COOLDOWN_MS` — by which point the request has
landed or been refused. A confirmation that does arrive supersedes that
waiting pass, so a renamer who stays on the page still updates peers at once
and costs them one read, not two. Both writes go through the
`getStatus() === "attached"` check `PresenceIdentityRepair` applies
(`components/collab-document-provider.tsx`); a detached document is never
written to. Presence only carries "it changed" —
Postgres stays the source of truth — and being ephemeral it lands in no
snapshot, revision, or copy. `SiteHeader` follows its `title` prop only while
the input is closed, so a peer's rename never replaces a draft being typed.
Not a root field: that would duplicate Postgres
(CLI / v1 renames would bypass it) and the notes root is CodePair-compatible.
Not `broadcast`: in `@yorkie-js/sdk` 0.7.25 it lives on `Channel`, a second
attachable per editor. Share-link pages need none of this; they re-resolve the
link on an interval and on focus.

### Auth Flow

Authentication is handled entirely via the backend (GitHub — and optionally
Google — OAuth + JWT cookies). The frontend's role is:

1. **Login page** — Renders provider links in the order Google, Apple,
   GitHub, at equal weight (a lone GitHub link keeps the primary fill).
   `/auth/google` appears when `GET /auth/providers` reports that this
   deployment has a Google OAuth client, and never inside an app shell,
   which has no Google sign-in path. That call is what decides the Google
   button: Google is optional and configured per *install*, so a build-time
   `VITE_` flag could not answer it for an image built once. It never
   rejects — an unreachable backend degrades to GitHub only, which is what
   every deployment has today.
2. **Session check** — `PrivateRoute` calls `fetchMe()` (GET `/auth/me` with
   `credentials: "include"`) on mount. If the cookie is valid, the backend
   returns the user object.
3. **Anonymous-safe session checks** — Public contexts like `PublicRoute` and
   shared-link pages call `fetchMeOptional()`. If access token is expired, it
   calls POST `/auth/refresh` once and retries `GET /auth/me`; otherwise it
   treats `401` as unauthenticated (`null`). Both throw
   `BackendUnreachableError` when the request gets no response at all, and
   the two route guards show the offline screen for it rather than the
   sign-in page ([Offline app shell](#offline-app-shell)).
4. **Logout** — POST `/auth/logout` clears auth cookies; frontend redirects to
   `/login`.
5. **401 handling** — `fetchWithAuth()` wraps authenticated API calls. On
   `401`, it first calls POST `/auth/refresh` once, retries the original
   request if refresh succeeds, and only then performs best-effort logout
   cleanup, redirects to `/login`, and throws `AuthExpiredError` so UI handlers
   can avoid showing generic API toasts.

### Document Management

Documents are managed via the backend REST API with TanStack React Query for
caching and mutations.

**API layer** (`packages/frontend/src/api/documents.ts`):

| Function | Method | Endpoint |
|----------|--------|----------|
| `fetchDocuments()` | GET | `/documents` |
| `fetchDocument(id)` | GET | `/documents/:id` |
| `createDocument({ title, type?, fileId? })` | POST | `/documents` |
| `renameDocument(id, title)` | PATCH | `/documents/:id` |
| `moveDocument(id, { workspaceId?, folderId? })` | PATCH | `/documents/:id` |
| `moveDocuments(ids, target)` | PATCH | `/documents/move` |
| `deleteDocument(id)` | DELETE | `/documents/:id` |
| `deleteDocuments(ids)` | POST | `/documents/delete` |
| `copyDocument(id)` | POST | `/documents/:id/copy` |
| `copyDocuments(ids)` | POST | `/documents/:id/copy` (one per id, sequential) |

#### Request URLs: one id, one segment

Every id interpolated into a request path — document, workspace, folder, share
link, datasource, file, analytics — goes through `seg()`
(`packages/frontend/src/api/url.ts`, re-exporting `@wafflebase/core/url`), and
this is a rule for the whole API layer, not a habit of one module:

```ts
const res = await fetchWithAuth(`${BACKEND_BASE}/documents/${seg(id)}/file`);
```

Ids reach these modules from `useParams`, so they arrive from the URL bar and
from pasted links as readily as from a previous API response — "the server gave
us this id" is not an access-control boundary. Unencoded, an id carrying `/` or
`..` walks the request onto an endpoint the caller never named, and
`fetchWithAuth` sends it with the user's session attached: a link like
`/workspaces/..%2F..%2Fauth%2Flogout/settings` is enough.

`seg()` is `encodeURIComponent` plus one refusal: a bare `.` or `..` throws
rather than being sent, because `encodeURIComponent('..') === '..'` and the URL
parser resolves dot segments however they are spelled. No id is ever a dot
segment, so the throw is a bug report, not a user-facing state — it surfaces as
a rejected promise from the `async` API function and lands in the caller's
query error state.

A partially applied guard is worse than none, because it reads as covered: add
`seg()` with the interpolation, in every module, at the time you add it. The
CLI enforces the same rule against the same API, and it is the *same* rule, not
a parallel one: the implementation lives in `@wafflebase/core/url` next to
`isSafeUrl` — the package's existing home for URL-safety primitives that had
already been duplicated once — and `packages/frontend/src/api/url.ts` and
`packages/cli/src/client/url.ts` are both re-exports of it, so a fix to the
refusal set cannot land on one client and miss the other. See
`docs/design/cli.md` §10 for the end-to-end argument.

**Document list** uses TanStack Table with sorting, filtering, and pagination.
Row click navigates to the type-specific detail route via `getDocumentPath()`.

Additional shipped frontend surfaces the sheets integration relies on but this
doc does not detail: data validation
(`packages/frontend/src/app/spreadsheet/data-validation-panel.tsx`), a threaded
comments system, and URL-based share links
(`packages/frontend/src/api/share-links.ts`).

**Document detail** wraps `SheetView` in a `DocumentProvider` that connects to
the Yorkie document with key `sheet-{id}`. The sheet and datasource tab views
are lazy-loaded per active tab, and the datasource selector dialog is loaded
on demand when adding datasource tabs.

#### Multi-Editor Integration

The frontend hosts several editor types from a single document list.
`Document` carries a `type: DocumentType` field where `DocumentType =
"sheet" | "doc" | "slides" | "pdf" | "note" | "image" | "board"` (DB default
`"sheet"`, so legacy rows stay valid without migration); the create endpoints
accept an optional `type` (and `fileId` for the static file types). The "New"
dropdown in the document list offers one entry per type, and a type indicator
column/icon distinguishes them in the list.

Routing keys off `doc.type`, resolved by a `getDocumentPath(doc)` helper:

| Type | Route | Detail component |
|------|-------|------------------|
| `sheet` (default) | `/s/:id` | `DocumentDetail` (sheets) |
| `doc` | `/d/:id` | `DocsDetail` |
| `slides` | `/p/:id` | `SlidesDetail` |
| `note` | `/n/:id` | `NotesDetail` |
| `board` | `/b/:id` | `BoardDetail` |
| `pdf` / `image` | `/f/:id` | `FileDetail` |

Each editor binds its own Yorkie document key — e.g. sheets use `sheet-{id}`
and docs use `doc-{id}` — so they never collide even when they share the same
underlying document UUID. The docs editor uses `YorkieDocStore`, a `DocStore`
implementation backed by the Yorkie Tree CRDT (parallel to `YorkieStore` for
sheets). The PDF/image (`FileDetail`) types are static blob documents with no
Yorkie CRDT editing.

### Type Definitions

```typescript
// src/types/documents.ts
type DocumentType =
  | "sheet" | "doc" | "slides" | "pdf" | "note" | "image" | "board";

type Document = {
  id: string;
  title: string;
  type: DocumentType;
  description: string;
  createdAt: string;
  updatedAt?: string;       // populated only by documents-list endpoints
  workspaceId: string;
  folderId?: string | null; // null/absent = workspace root
  author?: DocumentAuthor | null;
  editors?: DocumentEditor[];
  canManage?: boolean;      // set only by documents-list endpoints
};

// src/types/users.ts
type User = {
  authProvider: string;
  username: string;
  email: string;
  photo: string;
};

// src/types/worksheet.ts — See Document Shape section above for full types

// src/types/datasource.ts
type DataSource = {
  id: string;
  name: string;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;  // Always masked from API
  sslEnabled: boolean;
  authorID: number;
  workspaceId: string;
  createdAt: string;
  updatedAt: string;
};

type QueryResult = {
  columns: QueryColumn[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  executionTime: number;
};
```

### Theme System

The `ThemeProvider` (`packages/frontend/src/components/theme-provider.tsx`) manages three modes:
`"light"`, `"dark"`, and `"system"`.

- Persists the user's choice in `localStorage` under `"vite-ui-theme"`.
- Applies the resolved theme as a class on `<html>` (either `light` or
  `dark`).
- Listens to `matchMedia("prefers-color-scheme: dark")` for system mode.
- The `useTheme()` hook exposes `{ theme, resolvedTheme, setTheme }`.
- The resolved theme string is passed to `@wafflebase/sheets`'s `initialize()`
  so the Canvas renderer uses matching colors.

Styling uses Tailwind CSS v4 with custom CSS variables in OKLch color space
defined in `packages/frontend/src/index.css`. UI components are Radix UI primitives styled with
Tailwind (shadcn/ui pattern).

### Browser-Persisted Preferences

Display preferences that need no server round-trip live in `localStorage` and
are read through a `useSyncExternalStore` hook rather than a React context —
the same pattern `packages/frontend/src/app/documents/use-upload-queue.ts` uses.
The theme above is the oldest instance; **date display format**
(`packages/frontend/src/lib/date-format-preference.ts`) is the second.

| Preference   | Storage key              | Values                  | Default    |
| ------------ | ------------------------ | ----------------------- | ---------- |
| Theme        | `vite-ui-theme`          | `light`/`dark`/`system`  | `system`   |
| Date format  | `wafflebase-date-format` | `relative`/`exact`      | `relative` |

The date-format module is the reference shape for adding another one:

- `getDateFormat()` is the `useSyncExternalStore` **snapshot**, so it runs
  during render and must never throw; an unrecognized or absent stored value
  falls back to the default.
- `setDateFormat()` persists and then dispatches a custom
  `wafflebase-date-format-change` event on `window`. This is required because
  `storage` only fires in *other* tabs — the Settings page and the documents
  list are separate route trees in the *same* tab, so without it they drift.
- `subscribe()` listens to both that custom event and `storage`, which is what
  makes the preference consistent across components and across tabs.
- Storage access is guarded on **both** sides. Touching `localStorage` throws
  SecurityError in Safari private mode, with blocked third-party storage, and
  in sandboxed iframes; `setItem` alone throws QuotaExceededError when storage
  is full. A failed write falls back to a session-only in-memory mirror (the
  choice applies now, but does not survive a reload) which a later successful
  write clears, so storage stays the single source of truth and a stale mirror
  can never outvote a key another tab has changed. A failed read falls back to
  the default. `ThemeProvider` applies the same two guards
  (`readStoredTheme`/`writeStoredTheme`) — before that it could throw out of
  render and blank every route.

Anything that must follow the user across devices belongs in the backend
instead (`user-doc-styles/` is the precedent), not here.

## Risks and Mitigation

**React 19 StrictMode double-mount** — `SheetView` uses a `didMount` ref to
prevent initializing the Canvas engine twice in development. This is necessary
because `@wafflebase/sheets` manages its own DOM and event listeners outside of
React's lifecycle.

**Yorkie connection failures** — If the Yorkie server is unreachable, the
`DocumentProvider` will fail to connect. Currently this surfaces as a loading
state. A future improvement could add offline fallback to `MemStore`.

**Cookie-based auth and CORS** — All API calls use `credentials: "include"`,
which requires the backend to set `Access-Control-Allow-Credentials: true`
and an explicit origin (not `*`). The backend's CORS config handles this, but
misconfiguration will silently break auth.
