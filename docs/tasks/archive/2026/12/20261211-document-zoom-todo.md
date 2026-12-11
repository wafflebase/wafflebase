# Document Zoom — Task Tracking

Design doc: [document-zoom.md](../../design/document-zoom.md)
Branch: `feat/document-zoom`
PR: [#1267](https://github.com/wafflebase/wafflebase/pull/1267)
Status: **merged**

## Decisions (2026-12-11)

- [x] Shortcuts are route-scoped document zoom on every editor; page zoom
      lives in the browser / Tauri View menu (`CmdOrCtrl+Alt+=/-/0`)
- [x] Every editor and viewer surface owns two-finger pinch; chrome never
      scales
- [x] One ladder with per-type clamps; zoom remembered per viewer, per
      document, per device class (localStorage); Fit stays Fit
- [x] Scope: all 28 critique findings (F1–F20, P-1–P-8)

## Critique baseline

`/impeccable critique` 2026-12-11: **19/40 (Poor)**, P1 9 · P2 13 · P3 6.
Snapshot: `packages/frontend/.impeccable/critique/2026-12-10T18-07-54Z__src-app-slides-toolbar-zoom-control-tsx.md`.

## Phase 0 — shared kit (sequential)

- [x] `app/shared/zoom/`: ladder, controller, `ZoomControl`, shortcuts hook,
      wheel + Safari gesture hook, touch pinch hook, persistence, `ZoomToast`
      (F3, F7, F9, F10, F11, F13, F18, F19, P-6, P-7, P-8)
- [x] Board migrated onto the kit; `Mod+0` → Fit (F10)
- [x] Slides imports `ZoomControl` / controller from the kit
- [x] Hunt harness wires slides and board controllers (F20)
- [x] Tauri View menu page-zoom accelerators (F1) — Zoom In / Zoom Out
      only; Actual Size keeps none because `Mod+Alt+0` is Docs' "Reset
      block to paragraph" (design doc updated)
- [x] Unit tests for every kit module

## Phase 1 — parallel lanes (one worktree each)

- [x] **Sheets**: toolbar control, shortcuts, anchored wheel, anchored phone
      pinch, cell editor + overlays follow zoom, zoom event, persistence,
      readout (F1, F2, F6, F8, P-5) — branch `feat/document-zoom-sheets`;
      also fixes the scroll extent (50% could not reach the second half of
      the sheet, 200% scrolled past the end), tablet touch pinch, share-link
      persistence under the token, and the hunt harness sheet controller
- [x] **Docs**: user zoom vs Fit width, desktop opens at 100%, rulers scale,
      overlays follow, phone pinch, persistence, readout, slides text-box
      regression (F5, F12, F14, P-2) — engine `setZoom` / `getZoom` /
      `getFitScale` / `onFitScaleChange` / `setFitHidesRulers`;
      `app/docs/docs-zoom.ts` binds the kit; owner route, share link and
      hunt harness wired. Slides suite green (text-box scale unchanged)
- [x] **Slides**: desktop shortcuts / wheel / gesture, coarse two-finger
      pinch + pan, Fit chip, mobile view pinch + menu entry, share-link
      persistence (F2, F4, F14) — branch `feat/document-zoom-slides`.
      Touch hosts cap the ceiling at iOS's 16.7M-px canvas budget
      (`slidesZoomRange`: 82% on a 3× phone, 123% on a 2× tablet) and a
      phone's floor drops to 10% (its Fit is ~20%); pinching past the fit
      scale snaps to Fit. The hunt harness slides surface got the same
      wheel / shortcut / toast wiring for browser checks.
- [x] **Notes + viewers**: notes font zoom; PDF zoom; image viewer sizing,
      Fit vs 100%, input paths; design-doc corrections (F15, F16, F17, P-4)
      — branch `feat/document-zoom-notes-viewers`

## Phase 2 — integrate

- [x] Merge lanes into `feat/document-zoom`, resolve conflicts (task files
      and the hunt harness only)
- [x] `pnpm verify:self` green (pre-push gate; chunk budget moved 305 → 307
      with a measured reason after a manualChunks group proved eager)
- [x] Visual baselines checked in Docker: all 220 matched, no regeneration
      needed
- [x] `/self-review`: three panel rounds (round 3 re-run after a usage-limit
      infra failure); every blocking finding fixed with a test
- [x] Re-run `/impeccable critique`: 19 → 24 / 40; F2, F3, F7, F12, F13,
      F15 fixed after it (not re-scored)
- [x] One PR — [#1267](https://github.com/wafflebase/wafflebase/pull/1267)

## Review

- **Shape that worked:** pin the kit API in a design doc, build the kit
  sequentially, then four lanes in worktrees each followed by a reviewer in
  the same worktree. Conflicts at merge were confined to the task files and
  the hunt harness, which every lane touched.
- **What review caught that lanes did not:** iOS dual gesture streams, sheet
  pointer hit tests outside the zoom path, share tokens in storage keys, a
  PDF raster racing its own release, duplicated anchor math.
- **What only screenshots caught:** the zoom trigger pushing Bold / Italic
  off the phone toolbars.
- **Left for follow-ups (P2/P3 from the re-critique):** board key path via
  the kit (F4), one viewer control (F5), one readout placement (F6), shared
  phone zoom menu (F8), doc Fit width = 100% (F9), result-grid control
  (F10), Mod+0 / Shift+1 hints (F11), curated rungs (F16), window zoom
  readout (F17), restore cue (F18), toolbar pinch (F19), typed % (F14).
