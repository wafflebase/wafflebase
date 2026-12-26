# Repaint phone slides when images and fonts arrive

## Problem

On a phone a deck could stay as first painted (missing images, fallback text)
until the user moved to another slide and back.

- The edit canvas has no per-frame loop, and passed no `onAssetLoad`.
- The thumbnail strip passed no load callback, and its first frame could fall
  before any thumbnail canvas was mounted.
- `MobileSlidesView` never requested the Google Fonts stylesheet. Where it was
  requested, nothing repainted a canvas painted before it landed.
- The edit canvas ignored store changes the editor did not make, so a peer's
  edit stayed invisible the same way.
- Slides relied on `loadingdone` alone, which Safari never fires.

## Plan

- [x] Failing tests: edit canvas, strip, stylesheet, `fonts.ready`
- [x] `onAssetLoad` on the phone editor, coalesced per frame
- [x] Load callback and `slideIds` dependency on the strip
- [x] Request the stylesheet on the phone; announce it once connected
- [x] Repaint the phone edit canvas on store changes, as `SlidesView` does
- [x] One `onFontsLoaded` for the editor, presenter and phone view
- [x] Before/after in Chromium phone emulation with delayed image and CSS
- [x] Before/after in Safari on the iOS 27.2 simulator

## Known limitations

- A text box open for editing (`packages/docs/src/view/text-box-editor.ts`) still relies
  on `loadingdone` alone, so on WebKit it can keep fallback widths until its
  next layout.
- A peer's edit during a drag repaints without the drag preview until the finger
  moves again, as on desktop.
- Not checked on a physical iPhone.

## Review

Shipped in PR #1377.
