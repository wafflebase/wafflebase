# Mobile touch interactions — todo

Goal: on phones and tablets, long-press does what the app means (open the
item's menu) instead of starting the system text selection or callout, and
a swipe never trips a control that reacts to the finger landing. Two user
reports started it: the document list's "⋯" menus opened on touch-down, so
scrolling the list popped them, and long-press selected text, sometimes the
whole content area.

A five-way read-only audit (shared primitives, workspace lists, sheets,
docs/slides/board, notes/chat/forms/viewers) found both have one root cause
each, plus per-surface gaps. Branch `fix/mobile-touch-interactions`, one PR.
Parallel workstreams with strict file ownership; the shared foundation went
in first.

Reproduction runs on Chromium's mobile emulation (Pixel 7 / iPad Pro 11)
with real touch gestures (CDP `Input.synthesizeTapGesture` with a duration
for a hold, `Input.synthesizeScrollGesture` for a swipe). Xcode's
Simulator.app is not installed on the dev machine, only the iOS runtimes,
so the iOS simulator could not be driven. Headless Chromium paints no iOS
callout, so selection/callout is asserted through computed `user-select`,
`window.getSelection()` and the events that fire.

## 0. Shared foundation (integrator)

- [x] `DropdownMenuTrigger`: touch/pen open on lift (`pointerup`; a pan's
      `pointercancel` drops it; `click` fallback), not `pointerdown`
      (Radix 2.1.7 opens on pointerdown for every pointer type). Mouse and
      keyboard unchanged. One fix covers all 46 call sites.
- [x] `useLongPress` moved to `src/hooks/`; one `fired` flag for the timer
      and Android's `contextmenu`; handled `contextmenu` stops propagating;
      mouse right-click calls the same callback without arming the click
      swallow; the callback gets the press point.
- [x] `index.css`: on `(pointer: coarse)` the body is non-selectable with no
      touch callout or tap flash; fields, editable regions, CodeMirror and
      `[data-selectable]` opt back in.
- [x] Tests: `dropdown-menu-touch.test.tsx` (red on main, green here),
      `use-long-press.test.tsx`.
- [x] Browser: swipe starting on a "⋯"/"New" trigger opened the menu on
      main; no longer does; a tap still opens it.

## W1. Workspace lists (documents, grid, recents, templates)

- [x] Long-press (and desktop right-click) on a row/card opens its "⋯" menu
      (menus controlled by `menuRowId`; `use-row-interactions.ts`); a hold
      on the ⋯ trigger or checkbox stays theirs; the lifted finger does not
      navigate
- [x] Rows/cards not HTML5-draggable on coarse pointers
- [x] Template gallery images `draggable={false}`; a stray selection
      elsewhere no longer eats a row tap
- Deferred (PR Known limitations): Recents strip long-press menu: deferred (cards carry no row actions)
- [x] Recents strip no longer fades its start edge on load: mandatory snap
      scrolled 4px past the `px-1` inset (`scroll-px-1`); browser before
      `scrollLeft` 4 / `both`, after 0 / `end`, at the end `start`

## W2. Sheets

- [x] Long-press runs on every coarse pointer (tablet too), 500ms / 10px,
      selecting the cell/header under the finger before the menu
- [x] Object layers: a touch tap selects, only a selected object moves;
      pan/pinch starting on an object reach the grid
- [x] Headers select on touch-up; a header-strip scroll selects nothing
- [x] Android's native `contextmenu` swallowed during a hold: one open
- [x] Tab strip: mouse-only drag; tab long-press via `useLongPress`
- Deferred (PR Known limitations): Long-press on a chart/shape opens no menu (none exists for objects)

## W3. Docs, Slides, Board

- [x] Docs `TextEditor.enableTouchHold()`: a hold selects the word under
      the finger and opens the docs/table context menu there (iOS too)
- [x] Board / slides tablet: covered by the global CSS (verified)
- [x] Slides thumbnail panel: touch selects on tap, long-press menu, no
      native drag on touch
- [x] Mobile slides strip: long-press menu (duplicate, move, delete);
      suppression in view mode too
- [x] Slides Android menu opens once per hold
- Deferred (PR Known limitations): Full docs touch selection model (drag handles): out of scope

## W4. Forms, chat, comments, files, notes

- [x] Form outline: mouse sensor + touch sensor (250ms hold); 44px grip
- [x] Reaction chip hold opens only the reactors list (regression test)
- [x] Channel list hold via `useLongPress` (500ms / 10px), no navigation
- [x] `data-selectable` on comment bodies and form text; notes preview and
      PDF text spans opt back in by CSS
- [x] Image viewer `draggable={false}`, keeps Save Image callout

## Verification

- [x] `pnpm verify:fast`
- [x] Browser before/after per workstream, then all workstreams rerun on
      the integrated tree (documents, docs, board, slides phone/iPad,
      sheets iPad, forms, chat, comments, files, notes)
- [x] `/self-review`: 3 rounds (bound), last fixes landed after round 3

## Review

PR #1355. Both reported problems are fixed at the root (the shared
trigger, the coarse-pointer selection policy) and every audited surface has
its long-press path, each reproduced in the browser on `main` and
re-verified on the integrated branch with real CDP touch gestures. A third
report during the work (the recents strip's start fade on load) was
reproduced (`scrollLeft` 4, `both`) and fixed (0, `end`). Self-review ran
the full three rounds; the last round's two findings were fixed rather than
disputed. Open for a human: a pass on a real iPhone/iPad, since the iOS
simulator GUI was not available; the deferred items above go in the PR's
Known limitations.
