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
