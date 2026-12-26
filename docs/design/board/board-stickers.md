---
title: board-stickers
target-version: 0.7.3
---

# Board Stickers

## Summary

A Sticker tool for decorating a board. Pick a crayon-style sticker, then
click to stamp it, as many times as you like. A placed sticker is an ordinary
image element, so it can be moved, resized, rotated, copied and undone.

The artwork is a curated subset of [Trazo](https://github.com/AdityaKodez/trazo)
(MIT).

Stickers are not stamps. A **stamp** (`root.stamps`) is a reaction to an
element: six fixed kinds, carries the stamper's name, follows its element, and
is dropped from copies. A **sticker** is decoration: board content that belongs
to nobody.

### Goals

- Stamp stickers repeatedly, anywhere, including on empty canvas.
- Edit a placed sticker with the tools images already have.
- Stickers appear in PNG / PDF export, thumbnails, copies and templates.
- Works for share-link editors: placing one uploads nothing.

### Non-goals

- User-uploaded sticker packs, search, recolouring, animation.
- Stickers in slides or docs (pasting one there may work, but is not a goal).
- Changing stamps or voting.

### Anti-goals

- An emoji look. That is why the artwork is not an emoji set.
- Growing the document by the artwork's bytes on every placement.

## Behaviour

```text
        ┌ Animals | Food | Nature & seasons | … ┐
        │  [ ] [ ] [ ] [ ] [ ] [ ]             │
        │  [ ] [ ] [ ] [ ] [ ] [ ]             │
        └──────────────────────────────────────┘
[Select▾] │ [Draw][Sticky][Shape][Text][Section][Stamp][Sticker] │ [+]
```

- The Sticker button arms the tool with the last sticker used and shows its
  tray above the dock, as the Shape tool does. It sits under `+` when the dock
  is compact.
- Picking a sticker in the tray switches to it. A translucent preview follows
  the pointer.
- Each click places one, centred on the pointer, 120 world px on its longer
  side. The tool stays armed and the new sticker is not selected.
- Esc, or picking another tool, disarms it. Exactly one board tool is live.
- One click is one undo step. A double click places one sticker, not two
  stacked ones. Opening the canvas menu also disarms the tool.
- On touch, a tap places a sticker; one-finger pan and pinch still navigate.
- Hidden for read-only viewers.
- Enabled for share-link editors, although a mount without a workspace disables
  the rest of the dock: a sticker needs no upload.
- Placing one spends the board's one-shot fit-on-open. On an empty board the
  first sticker is also the first content, and the fit would otherwise move it
  off the pointer.

## Approaches

1. **Image element plus a separate dock tool (chosen).** Selection, resize,
   rotation, undo, sync, export and copy already work for images. No schema
   change. Costs one more dock button.
2. **Extend `root.stamps`.** Smallest UI change, but stamps are DOM overlays
   tied to an element: no empty-canvas placement, no resize, no export, and
   copies drop them. Each contradicts a goal.
3. **Image element, inside the Stamp tray.** Saves a button, but the Stamp tool
   becomes Vote during a vote and is absent on share links, so stickers would
   vanish in both cases.

## Artwork and its URL

59 stickers in seven categories are committed under
`packages/frontend/public/stickers/trazo/` with Trazo's MIT licence text. They
come from `trazo-stickers@0.8.0` through `scripts/build-stickers.mjs`, run by
hand, not a runtime dependency. Boards store these URLs for good, so **a published file is never
renamed or removed**; a package upgrade must not be able to do that.

Drawings that resemble a known character or brand are left out.

`data.src` stores the path alone, `/stickers/trazo/<id>.svg`, which resolves
against whatever app origin the reader is on. Exports fetch through
`resolveImageUrl`, which sends other relative paths to the API origin and so
makes an exception for `/stickers/`. Rejected:

- An absolute URL ties the board to the address its author happened to use: a
  sticker placed on `localhost` or a second hostname breaks for everyone else.
- A `data:` URI costs roughly 15 KB of document per placement.
- A workspace upload needs a request before the first stamp, duplicates the
  files per workspace, and the upload route refuses SVG.

The generator adds a white die-cut border to each drawing, and a faint shadow
that keeps the border visible on a white board. Both are baked into the file, so
every client and export draws them alike. They reuse the drawing's own paths
(`<use>`), which keeps the files small.

Each SVG carries an explicit `width` and `height`: without an intrinsic size
some browsers draw nothing to a canvas. `data.alt` is the sticker's English
name, which is what agents and exports read.

## Known limits

- The server-side preview (MCP `render_preview`) embeds only workspace images,
  so a sticker shows as a placeholder there.
- PPTX export of a sticker pasted into a deck is unverified.

- The preview keeps its size after a keyboard zoom until the pointer moves.

## Parts

| Part | Where |
| --- | --- |
| Catalogue (id, category, label, aspect) | `board/stickers/catalog.ts` |
| Tool state | `board/stickers/sticker-tool.ts` |
| Click, preview, placement, exclusivity | `board/stickers/sticker-placement.ts`, attached in `board-view.tsx` |
| Dock button and tray | `board/stickers/sticker-controls.tsx`, `board-tool-dock.tsx` |
| English and Korean labels | `board/stickers/messages.ts` |

Paths are under `packages/frontend/src/app/`.

## Verification

- Unit: placement geometry, tool exclusivity, one undo step per click, and
  every catalogue entry has a file with an intrinsic size.
- Browser: stamp several on empty canvas and over a sticky, move and resize
  one, undo, reload, and see it from a second client and a share link.
- PNG and PDF export contain the stickers.
- Phone width: tray fits, tap places, pan does not.
