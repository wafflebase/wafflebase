# Document Zoom — Lessons

- The Tauri macOS app runs WKWebView: a trackpad pinch arrives as Safari
  `gesturestart`/`gesturechange` events, never as ctrl+wheel. A zoom path
  that only handles ctrl+wheel is dead in the desktop app.
- Tauri v2 leaves `zoomHotkeysEnabled` off and our View menu zoom has no
  accelerators, so an unhandled `Cmd+=` in the desktop app does nothing at
  all; it does not fall back to page zoom as it does in a browser.
- An automatic fit-to-width scale cancels browser zoom (WCAG 1.4.4): page
  zoom shrinks the CSS container, so the fit factor drops and content barely
  grows. Desktop documents must open at an absolute size.
- Before giving a Tauri menu item an accelerator, grep every editor's
  shortcut catalog for the chord: a menu accelerator wins over the page.
  `CmdOrCtrl+Alt+0` looked free and is Docs' "Reset block to paragraph".
- `useIsMobile()` reports `false` on its first render. Anything keyed on
  device class at mount (zoom persistence) must read the breakpoint
  synchronously, or a phone restores the desktop value first.
- A board's Fit is an action, not a value: the shared controller's
  `set()` early-returns on an unchanged value, so every write path (menu,
  step, reset) has to go through the binding's intent function, not just
  `set`.
- Know which space a scroll offset lives in before scaling anything by
  zoom. The sheet keeps scroll in unzoomed px, so sizing the scroll area
  as `content × zoom` was wrong at every zoom but 100%. For an anchored
  zoom, resize the scroll area before writing the new scroll, or the old
  range clamps it.
- When a gesture must carry an anchor the controller cannot, apply it to
  the engine first and report the result with its source; the bound
  subscription then sees no change. Reporting first loses the anchor, and
  echoing engine changes back as `program` hides the readout.
- Attach wheel and pinch to the box that holds the canvas AND the objects
  laid over it (charts, images, popovers), not to the canvas container: a
  ctrl+wheel that lands on a chart otherwise page-zooms the whole app.
- Past `GridContainer`'s 10M px cap the sheet's scroll offset is remapped
  through the scroll range, so any extent change moves it. A zoom must
  write the scroll back even when nothing anchors it.
- A scroll-based zoom resizes the canvas backing store (CSS size × dpr²).
  iOS paints nothing past 16,777,216 px, and the slides editor cannot lower
  its dpr after mount, so a touch host has to cap the zoom range instead
  (a 3× iPhone tops out near 82% of the 1920-wide slide).
- "Fit / 200%" on a phone is a 10× jump: Fit there is ~20%. Ranges and
  double-tap targets read as absolute levels must be checked against the
  phone's fit scale, not the desktop one.
- A ref-reading effect in a view with a loader early return must depend on
  whatever un-gates the DOM (`loading`): tests that mock `loading: false`
  pass while the real route, whose first render is the loader, never
  attaches the listeners. Mock the loader → deck transition in a test.
- `useZoomShortcuts` is per route, so every layout that can render the
  editor needs it — the phone layout too (a narrow desktop window gets it)
  — and every route with a presentation passes `enabled: false` while it
  owns the screen.

## Self-review

- Round 1: blocked on correctness (PDF raster drew after its page left
  range) and security (share tokens in zoom keys). Fixed both with tests.
- Docker browser lane: all 220 visual baselines matched, interaction passed.
  The hunt-oracle slides drag failed once (landed 41px short) and then
  passed twice in Docker with and without a speculative harness change, so
  it was a flake; the change was dropped rather than shipped unproven.
- Before -> After at 393px caught what no test or review did: a zoom
  trigger at the front of a phone toolbar strip pushed Bold/Italic off
  screen in Docs, Sheets and Notes. Look at phone shots before calling a
  toolbar change done.
- Round 3: PANEL_INFRA_ERROR (usage limit, HTTP 429) — no lens ran; re-run with --force once the limit reset.
- Round 3 (re-run): blocked on blast-radius (sheet pointer hit tests
  ignored zoom: header bands, resize/hidden/freeze/fill/edge) and
  test-adequacy (syncScrollExtent unasserted). Fixed both with tests that
  fail on the old code / a mutated extent.
- User-found after the PR: board `Mod+=` page-zoomed the app. Its chords
  still went through the board tool-key handler, gated on focus inside the
  board root; the re-critique had flagged it (F4) and it was deferred. A
  P2 "consistency" finding on the one input every user tries first is a P1.
