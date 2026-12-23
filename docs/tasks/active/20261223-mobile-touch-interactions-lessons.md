# Mobile touch interactions — lessons

Paired with [`20261223-mobile-touch-interactions-todo.md`](20261223-mobile-touch-interactions-todo.md).

## Lessons

- **Radix triggers that open on `pointerdown` are a touch bug by default.**
  DropdownMenu 2.1.7 toggles in `onPointerDown` with no `pointerType`
  check; Select already opens on click for touch, Popover on click. Fix it
  in the shadcn wrapper by preventing the event (Radix's
  `composeEventHandlers` skips its handler when `defaultPrevented`) and
  opening on `click`, which the browser never sends for a pan.
- **Read `open` at pointerdown, not at click.** A tap on the trigger of an
  open modal menu first dismisses it (outside pointerdown); toggling at
  click would reopen it.
- **Test `pointerType === "touch" | "pen"`, not `!== "mouse"`.** jsdom's
  `fireEvent.pointerDown` leaves `pointerType` empty; treating that as
  touch would break every existing menu test.
- **Long-press needs CSS as well as JS.** The hook can time the hold, but
  only `user-select: none` + `-webkit-touch-callout: none` stop iOS from
  starting its own selection or callout. Doing that globally for coarse
  pointers with explicit opt-ins beats per-call-site classes that get
  forgotten.
- **Android fires both the timer and a native `contextmenu`.** Any
  long-press path needs one shared "fired" flag, or toggles flip twice.
- **A layer beside the scroller cannot pass a native scroll on.** Sheet
  objects sit next to the grid's scroll element, so `touch-action` on them
  never lets a swipe that starts there scroll the grid; the gesture hook
  has to pan it itself, on tablets as well as phones.
- **Android's native `contextmenu` can land after the lift.** "During the
  touch" is not enough for dedupe: keep a short grace window after a fired
  hold's `touchend`/`touchcancel`, or the late event reads as a right-click.

## Self-review rounds

- Round 1: 7 blocking (correctness, test-adequacy, blast-radius). Fixed the
  late native `contextmenu` re-firing a hold (`use-long-press.ts`, docs
  `text-editor.ts`, with tests); tablet swipe over a sheet object now pans
  the grid; added tests for the sheet's native-contextmenu dedupe and for
  the channel hold not navigating. Disputed "chat text uncopyable": chat
  rows were already `select-none` on touch on main (`message-item.tsx:434`)
  with a Copy text action.
- UI check (`/impeccable audit`, shared component): the detector ran on the
  25 changed frontend files with no findings; its 34 advisories are the
  pre-existing syntax-highlight literals in `notes-preview.css`. Keyboard
  pass on the documents list at 1280px: Tab reaches the row "⋯" with a
  visible ring, Enter/Space open with the first item focused, Esc closes
  and returns focus; a mouse press still opens on press. Touch at 412px
  (Pixel 7) and iPad Pro 11 emulation via CDP gestures per workstream.
- Round 2: 3 blocking (correctness, test-adequacy); the round-1 chat
  rebuttal held. Fixed a stale `panning` flag (a hold that turned into a
  drag returned early on lift and swallowed the next header tap; reset on
  every single-finger start, with a red-then-green test). Added a CSS
  contract test for the coarse-pointer selection policy. Disputed "touch
  `pointerdown` preventDefault suppresses click on iOS" with the Pointer
  Events spec (click is not a compatibility mouse event) and CDP tap runs.
- **Mandatory snap ignores the scroller's own padding.** With `px-1` and
  `snap-mandatory`, the browser snapped the recents strip's first card to
  the scrollport edge (`scrollLeft` 4 on load), so the overflow check read
  "both" and faded the start edge next to the first card. Give the strip a
  `scroll-padding` equal to its inline padding (`scroll-px-1`).
- Round 3 (the bound): 2 blocking. The panel upheld "touch `pointerdown`
  preventDefault may suppress click on iOS" over the spec-based rebuttal;
  rather than argue it a fourth time, the trigger no longer depends on
  `click`: touch opens on `pointerup`, a pan's `pointercancel` drops the
  press, `click` is only a fallback (CDP runs: a swipe gives
  pointerdown + pointercancel and opens nothing; a tap opens on lift).
  Fixed a hold inside the open sheet cell editor moving the selection and
  opening the cell menu (editable targets are left alone; red-then-green
  test). Loop stopped at the three-round bound; no fourth round.
- **Don't let a menu trigger hinge on one engine's click semantics.** Opening
  on `pointerup` with `pointercancel` as the "it was a scroll" signal is
  the same everywhere Pointer Events exist and needs no spec argument.
- PR review (CodeRabbit, 15 inline): all real, all fixed with red-then-green
  tests, triaged in four file-owned parallel agents. Themes: menus mounted in
  `document.body` outlive the React state they captured (slides strip: read
  the live deck per action, close on store change; documents: drop
  `menuRowId` when its row leaves); a touch fix that disables a native
  affordance needs a replacement path (tablet thumbnails got Move up/down)
  and must not disable it for the mouse (image viewer drag, forms middle
  button); "swallow for N ms after a hold" windows must end on a real
  mouse/keyboard activation (docs right-click, `useLongPress` click).
- **When a touch fix turns something off, check the mouse and the
  replacement.** Each disable (`draggable`, a sensor swap, a suppression
  window) needs a test that the desktop path still works and that touch
  users still have a way to do the thing.
- iOS simulator pass (Xcode 27 ships it as `DeviceHub.app`, not
  Simulator.app — that is why "no simulator" was concluded earlier). Two
  pre-existing board problems found there and fixed: the phone pen tray
  wrapped to four rows (285x200 of a 545px canvas; now one 58px row with a
  pen-style popover), and a double-tap on a sticky only selected it (iOS
  gives the canvas no `dblclick`; touch was also kept off the slow
  double-click). A short, still second tap on the selected element now
  enters edit through the slow double-click's entry.
- **Look for a simulator under its new name before declaring none.**
  `xcrun simctl list` showing runtimes means a GUI exists somewhere.
- **Touch editors cannot lean on `dblclick`.** Detect the second tap from
  the pointer stream (time window + fingertip travel), as the long-press
  is timed rather than taken from `contextmenu`.
