# Document Zoom — Task Tracking

Design doc: [document-zoom.md](../../design/document-zoom.md)
Branch: `feat/document-zoom`
Status: **in progress**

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

- [ ] Merge lanes into `feat/document-zoom`, resolve conflicts
- [ ] `pnpm verify:self` green
- [ ] Visual baselines regenerated in Docker once
- [ ] `/self-review`
- [ ] Re-run `/impeccable critique`, record the score
- [ ] One PR

## Review

(filled at the end)
