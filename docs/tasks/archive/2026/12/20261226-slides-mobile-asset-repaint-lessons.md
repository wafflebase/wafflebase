# Lessons — repaint phone slides when assets arrive

- A surface without a render loop must wire every async source itself. Compare
  the desktop and phone mounts line by line; #476 fixed only view mode.
- "Font not loaded" has two causes: the face is late, or nobody asked for it.
  Count the requests before adding a repaint.
- A repaint signal can hide a missing first paint. Block the other signals when
  checking one of them.
- Simulate a peer with a second replica and `applyChangePack`. A second store on
  the same document does not notify the mounted one, so it "reproduces" the bug
  with the fix in place too.
- `vi.useFakeTimers()` replaces a stubbed `requestAnimationFrame`.
- Measure a browser quirk before coding for it. Safari on iOS 27 fires
  `loading`, never `loadingdone`, and replaces `ready` per load; handling for a
  reused `ready` was guesswork and came out again.

## Self-review rounds

- Round 1: correctness blocked. The `fonts.ready` path left the text bitmap
  caches (`pixel-cache.ts`), which listen for `loadingdone` on their own. Fixed:
  `onFontsLoaded` empties them itself. Also fixed: a reused `ready` promise
  stopped the following.
  An independent reviewer found nothing blocking: one misplaced test comment
  (fixed) and two gaps recorded in the todo.
- Round 2: two blocked. Correctness: the reused-`ready` handling could settle
  early; removed, since Safari was measured not to reuse it. Test adequacy: no
  test held the strip's debounce once `slideIds` became a dependency; added.
- Round 3 (the bound): correctness repeated the reused-`ready` finding. Disputed
  in the PR body, since Safari was measured to replace `ready` for each load.
