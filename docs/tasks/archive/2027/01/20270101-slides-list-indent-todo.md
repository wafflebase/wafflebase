# Keep list markers clear of large text

**Created**: 2027-01-01

## Problem

A list made with the **Bulleted list** button on a slide drew its marker
against, or over, the first letters of the text. The built-in indent was 36 px
a level whatever the text size, which leaves 22 px for the marker. Slide body
text is 27 pt (36 px) and titles 44 pt (59 px), so a bullet, and even more a
number, did not fit. Lists with authored margins (PPTX import) were fine.

## Decisions

- In slides and boards the indent is 2.4 em a level, at least 36 px, where
  "10." fits. `computeLayout` works it out under `fitMarkers`, which Docs does
  not pass, so no Docs list moves. Caret, canvas, PDF and MCP preview read it
  from the laid-out block. Existing decks are repaired without a migration.
- One step for a whole list, from its largest marker. A step for each item,
  the first version, put an 18 pt item nested in a 27 pt one left of its
  parent's text.
- PPTX export writes the painted indent of app-made lists as `marL` / `indent`.
  It wrote none before, which PowerPoint shows as no indent at all. Imported
  lists without margins still export without them.

## Tasks

- [x] Reproduce with the product renderer
- [x] Failing tests (docs geometry, PPTX round trip)
- [x] `withListIndentSteps` in layout, read by painters and caret
- [x] PPTX export of app-made lists
- [x] Design docs
- [x] Check in the editor and a PDF export
- [x] `pnpm verify:fast`

## Not done

- Large text in Docs lists has the same overlap; fixing it moves documents.
- Text that shrinks to fit is exported with the indent of its full size.
