# Mobile app experience — lessons

Paired with [`20261226-mobile-app-experience-todo.md`](20261226-mobile-app-experience-todo.md).

- **Measure the web view before trusting an audit.** Agents reading code all
  proposed `innerHeight - visualViewport.height`; on the simulator both shrink
  together once WebKit has scrolled the page, and the inset reads 0.
- **A probe page inside the shipped shell settles web view questions in
  minutes.** Point the app's `server.json` at a local page that logs
  `visualViewport` and drive it with real touches.
- **A synthetic tap that logs nothing is not a negative result.** Relaunching
  with `simctl` lost the input channel; the first "no zoom" readings were
  taps that never landed. Require a positive event before reading a zero.
- **Type on the device, not only in tests.** Every agent had verified in
  Chromium with a simulated keyboard. The first real typing run lost every
  value after a Return: the commit is asynchronous, so keys pressed meanwhile
  went into the old cell's field and were overwritten. The panel now queues
  them (`mobile-edit-panel.tsx`).
- **Drive the software keyboard by tapping its keys.** The simulator's text
  input sends hardware keys 1–3 ms apart, and WebKit drops the ones after a
  field is cleared by script (`keydown` with no `beforeinput`). On-screen
  keys at typing speed lose none, Hangul included.
- **Check the machine's load before believing a device failure.** At a load
  average of 280 a tap became a long press, a menu would not close and jamo
  went missing. All of it passed once the load was under 25.
- **Look at a removed flag's readers before removing it.** The "advancing"
  ref looked like a re-entry guard; its other reader kept the panel open
  while Return moved the selection.
- **"It was the load" is a hypothesis, so trace it.** A document that bounced
  back to the list during a busy spell looked like throttling. A `history`
  recorder and the detail pages showed why: they redirected on the `me`
  query's `isError`, which a failed *refetch* also sets while the user is
  still known. A phone resuming without a network left its open document.
- **A text-size setting has to be tested at its largest step, on the screen
  that sets it.** At 200% the settings footer left 88px to scroll in, so the
  size was hard to set back; ⋮ and Done had left the screen. Touch targets in
  crowded bars are now pixels, and only text follows the setting.

## Reviews

- Impeccable `audit`, `harden`, `clarify` (one independent pass): 1 blocking,
  6 should-fix, 5 nits. Fixed: the settings footer, cell field width, slides
  Done and header ⋮ at 200%, focus into the comment sheet and speaker notes,
  a refresh that failed silently, Search's slot while loading, a Korean hint.
  Left as known limitations: the docs find bar over the first lines, focus
  after Edit/Done, the list's search row in landscape at 200%.
- `/self-review` round 1: correctness, test-adequacy and blast-radius blocked.
  Fixed, each with a test that failed first: values typed ahead of a rejected
  one were dropped; Delete over a selected image wrote while reading; a
  cancelled or two-finger touch kept a half-done image resize; the deck stayed
  zoomed after the keyboard left an open text box. Added the missing paint and
  touch-resize tests. Not a bug: hidden corner handles on a whole column
  (`getAutofillSelectionRect` answers only for cells).
- Round 2: only test-adequacy blocked, on the menu's Copy. Testing it found that
  Copy with nothing selected put the lent space on the clipboard. Also fixed:
  lifting and landing one finger of a pinch turned the presented slide. Removed
  a test the panel showed could not fail.
- Round 3: again only test-adequacy blocked, on an untested menu gate ("Insert
  comment" in a view-only document). The behaviour was right: `canComment` is
  false for a viewer. Pinned both sides. Not a bug: the caret "never blinks"
  after reading (`handleFocus` starts it). Three rounds is the cap, and each one
  blocked on a different, narrower gap; the PR's own review takes it from here.
- `verify:fast` does not run the `agent-arms` tests. A new optional prop on the
  sheets toolbar has to be named in `hunt-ui.test.mjs`; only `verify:self` says
  so.
- PR review panel (`@claude review`): 4 blocking, none held up against the code.
  Autofill starts on `mousedown`, which a finger's drag never sends, so tablets
  lost nothing (reported twice). `@yorkie-js/react` publishes `doc` only after
  `attach` resolves, so an unsynced one is never judged. A picture that finishes
  uploading after Done is meant to land; now commented and tested.
- Second panel run, on the rebased head: 5 blocking, all fair. Edit over a page
  margin left the caret off screen, Return wrote to the active cell rather than
  the anchored one, an edge swipe left with a half-typed cell, and two branches
  had no test. Checking them turned up one the panel missed: the draft's anchor
  read `rowOrder`, which a sparse sheet (#1381) does not have. After a rebase,
  grep the branch for what the other PR replaced; a clean merge does not say it.
- Third panel run: 3 blocking, all fair. `useIsMobile` answers false on a
  component's first render, so a layout that already knows it is a phone must
  say so (`phone`) and not leave a permission to the hook. The edge swipe
  listed what covers the screen by role and class; layers now mark themselves
  with `data-covers-screen`, so a new one has a way to say so.
