# Repaint phone slides when images and fonts arrive

## Problem

On a phone a deck could stay as first painted (missing images, fallback text)
until the user moved to another slide and back.

- The edit canvas has no per-frame loop, and passed no `onAssetLoad`.
- The thumbnail strip passed no load callback, and its first frame could fall
  before any thumbnail canvas was mounted.
- `MobileSlidesView` never requested the Google Fonts stylesheet. Where it was
  requested, nothing repainted a canvas painted before it landed.
- Slides relied on `loadingdone` alone, which WebKit does not reliably fire.

## Plan

- [x] Failing tests: edit canvas, strip, stylesheet, `fonts.ready`
- [x] `onAssetLoad` on the phone editor, coalesced per frame
- [x] Load callback and `slideIds` dependency on the strip
- [x] Request the stylesheet on the phone; announce it once connected
- [x] One `onFontsLoaded` for the editor, presenter and phone view
- [x] Before/after in Chromium phone emulation with delayed image and CSS
- [ ] Check on a real iPhone (WebKit)

## Not in this change

- The phone edit canvas does not repaint on a store change it did not make (a
  peer's edit); `SlidesView` does.
