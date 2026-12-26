# Show sticky text while editing anywhere on a board

## Problem

1. Double-clicking a sticky whose position is outside (0,0)–(1920,1080) opens
   an empty box: the text and caret are invisible until the edit ends.

## Cause

`enterEditMode` mounts the editing canvas of a fixed-size box over the whole
slide rect, so overflow shows while typing. A board has no slide rect; its
plane is unbounded, so a box above, left of, or past that rect paints outside
its own editing canvas. Reproduced on production: a sticky at y ≈ -254 painted
0 pixels, one at y ≈ -45 (text inside the rect) painted normally.

The same symptom has a second trigger: at 800% zoom on a 2x display a
slide-sized canvas is 30,720 px wide, past the browser limit, and paints
nothing wherever the box is. Found in self-review.

## Plan

- [x] Add a `fix-and-merge` skill and use this bug as its first run
- [x] Failing test: box at negative and at far coordinates on a board
- [x] Center the editing canvas on the box when the editor has a viewport
- [x] Verify in a real browser (hunt harness: box at negative coordinates)
- [ ] `/self-review`, PR, CI, review, merge

## Decisions

- Not "extend the canvas from the origin to the box": its size would grow with
  the distance and pass the browser's canvas limit.
- Slides keep the slide rect, which is where their overflow is clipped.
