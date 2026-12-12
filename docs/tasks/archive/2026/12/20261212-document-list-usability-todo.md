# Document list usability

A four-lens parallel review (design heuristics, detector/browser, phone,
keyboard/a11y) of `packages/frontend/src/app/documents/document-list.tsx`
scored it 27/40. The weak points came from the stock data-table template,
not from taste. This pass fixes the three groups the user picked; row
hierarchy, folder-trash semantics and a list keyboard model are out of scope.

## Pagination & selection

- [x] Page size 50 (TanStack default was 10), owned `pagination` state
- [x] `autoResetPageIndex: false` so the 5 s presence poll stops throwing the
      user back to page 1; reset to page 1 on folder/search/filter/sort change;
      clamp when the page count shrinks
- [x] Pager shows "1–50 of 127"; page change scrolls the list back to its top
- [x] Header checkbox selects the current page only; once the page is fully
      selected and more rows match, the selection bar offers "Select all N"
- [x] Prune selection keys whose row vanished (moved/trashed by someone else)

## Phone layout

- [x] Search result location line truncates (was 625px wide in a 359px table)
- [x] Below the `@md` container size, rows show a muted "date · owner" line
      (Modified and Owner columns are hidden there)
- [x] Breadcrumb stays on one line, segments truncate, current folder is text
- [x] Selection toolbar sticks to the top of the scroll area while selecting
- [x] Header checkbox gets the widened hit area the row checkboxes have

## Accessibility & dialogs

- [x] `aria-sort` on sortable headers; sort icons `aria-hidden`
- [x] One always-mounted status region: selection count, search result count
- [x] Loading skeletons carry `aria-busy` and a "Loading documents" label
- [x] Focus recovery: when the focused control unmounts (row trashed/moved,
      Clear selection, bulk action, folder opened), focus the row now at its
      index, else the search box
- [x] Folder create/rename dialogs submit through a `<form>` (IME-safe Enter,
      no duplicate create on double Enter); rename inputs select the name
- [x] Breadcrumb as `<ol>`, current segment `aria-current="page"`, focus ring
- [x] "Move to…" spelled with an ellipsis everywhere

## Verify

- [x] Unit tests for paging, page-scoped select all, pruning, focus recovery
- [x] `pnpm verify:fast`
- [x] Screenshots at 1440×900 and 393×659 (mocked API harness: dev user 360
      is a bot account and the backend rejects bot sessions)
- [x] `impeccable detect --changed`

## Phase 2 — the deferred findings, four parallel implementers

Agents share this checkout (no worktrees) and each owns disjoint regions of
`document-list.tsx`; none commits. Integrated and committed here.

- [x] Page index in the URL (`page` param; Back and reload keep the page)
- [x] Row hierarchy: muted tabular dates, owner name at wide sizes, distinct
      live-editing avatars, avatar initials at the 11px floor
- [x] Empty states: no header over no rows, one New per view, neutral
      non-pill filter badge
- [x] Keyboard model: arrows/Home/End, Shift+arrows, Space, Delete, F2, `/`
- [x] `/self-review` rounds + Impeccable UI check, then one PR

## Review

- Paging: 50 rows, owned state, no auto-reset on the poll; reset on
  folder/search/filter/sort; clamped when the list shrinks. Pager reads
  "1–50 of 62". Phase 2 then put the page index in the URL (`page`), so
  Back from a document and reload return to the same page.
- Select all is page-scoped; "Select all N" appears once the page is full.
  Selections of rows that vanished are pruned against every selectable item
  (not the type-filtered rows, which hide without deselecting).
- Focus recovery is one hook (`use-focus-recovery.ts`): it only acts when the
  last focused element inside the list is gone and focus sits on `<body>`,
  so a click on blank space never pulls focus back.
- Verified: 482 documents/workspaces/files tests (8 new), `verify:fast`,
  `impeccable detect` clean, screenshots at 393×659 (meta line, sticky
  selection bar, one-line breadcrumb, search table 359px in 359px — was 625)
  and 1440×900 light/dark (select-all link, pager).
- Phase 2 (four parallel implementers) landed the rest of the review: URL
  paging, row hierarchy, empty-state cleanup and a keyboard model. Still out
  of scope: folder deletion vs Trash (a backend and product decision).
