# iPhone Duo: tablet breakpoint at 640px

iPhone Duo's inner display is 669pt wide in portrait, so the app's single
phone/desktop line at 768px gives a 7.6" screen the phone shell. Move the
line to 640px (option A), paint the safe-area bands in the shell colour, and
fix the two editors that break when a fold crosses the line (folded 382pt ↔
unfolded 669pt now crosses it on every fold).

Measured on the Duo simulator (iOS 27.2, Safari): outer 382/594, inner
portrait 669×819, inner landscape 951×537, DPR 3 everywhere, UA iPhone,
`screen` stuck at the folded size. A fold fires 2–3 resizes with a
transient size (678×368 → 594×368).

## Plan

- [x] Breakpoint 768 → 640: Tailwind `md` (`--breakpoint-md`),
      `MOBILE_BREAKPOINT`, `DESKTOP_MIN_WIDTH`, board minimap query,
      comments; update tests
- [x] Safe-area bands take the shell colour (`--sidebar`) when the inset
      shell is showing (≥ md); phones below md unchanged
- [x] Sheets: mobile-only options (`hideFormulaBar`, `showMobileHandles`,
      `hideAutofillHandle`, mobile edit callback) follow `isMobile` live
- [x] Slides: crossing the line keeps the current slide and does not lose
      edits when swapping Mobile/Desktop layouts
- [x] Verify: iPhone portrait/landscape, iPhone SE landscape, Duo
      382/594/669/951, iPad; `pnpm verify:fast`
- [x] Side panels, chat panes and notes split keep their sheet / one-pane
      layouts below a separate `dock` line (768px)
- [x] Inputs keep 16px unless the pointer is fine (iOS zooms on focus)
- [x] Document list columns by container width; fixed sidebar respects
      the side safe areas
- [x] Design doc note, PR

## Out of scope (follow-ups)

- Docs reading position on fit-scale change (fold jump)
- Sidebar auto-collapse below 1024 outside slides
- Fold region (viewport segments) — flag-gated in Safari

## Review

PR #1264. Self-review ran 3 rounds (round 2 lost to the usage limit); every
blocking finding was fixed except sheet touch gestures above 640 (deferred,
matches iPad). CodeRabbit's 16 comments: 14 fixed, test-location request
withdrawn for existing suites, board minimap clearance deferred (pre-existing
on main). CI green on 4cc1922fd.
