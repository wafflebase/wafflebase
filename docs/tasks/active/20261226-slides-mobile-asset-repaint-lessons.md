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

## Self-review rounds

- Round 1: correctness blocked. The `fonts.ready` path left the text bitmap
  caches (`pixel-cache.ts`), which listen for `loadingdone` on their own. Fixed:
  `onFontsLoaded` empties them itself. Also fixed: a reused `ready` promise
  stopped the following.
  An independent reviewer found nothing blocking: one misplaced test comment
  (fixed) and two gaps recorded in the todo.
