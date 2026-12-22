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
