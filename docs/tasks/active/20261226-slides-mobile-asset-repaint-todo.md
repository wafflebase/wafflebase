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
- Slides relied on `loadingdone` alone, which WebKit does not reliably fire.

## Plan

- [x] Failing tests: edit canvas, strip, stylesheet, `fonts.ready`
- [x] `onAssetLoad` on the phone editor, coalesced per frame
- [x] Load callback and `slideIds` dependency on the strip
- [x] Request the stylesheet on the phone; announce it once connected
- [x] Repaint the phone edit canvas on store changes, as `SlidesView` does
- [x] One `onFontsLoaded` for the editor, presenter and phone view
- [x] Before/after in Chromium phone emulation with delayed image and CSS
- [ ] Check on a real iPhone (WebKit)
