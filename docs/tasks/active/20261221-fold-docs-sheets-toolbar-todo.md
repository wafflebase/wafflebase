# Fold the Docs and Sheets toolbars into a More menu when narrow

## Problem

On the homepage demo (960×540 iframe) the Docs and Sheets toolbars show
every control: Docs 25 buttons squeezed from 28px to 16px wide and still
overflowing, Sheets 26 buttons squeezed to 24px. Slides shows 12 and
folds the rest into ⋮ by measured width (`ToolbarOverflow`). Docs and
Sheets only collapse below the 640px viewport breakpoint, which an
iframe inside a wide window never hits.

## Plan

- [x] Move `ToolbarOverflow` (+ layout helper, tests) from
      `app/slides/toolbar/` to `components/`, labels as props
- [x] Docs desktop toolbar: wrap the foldable tail in `ToolbarOverflow`,
      row `[&>*]:shrink-0` so buttons stop squeezing
- [x] Sheets desktop toolbar: same
- [x] Fold priority: rarely used controls last in DOM order
- [x] Verify at 960px and full width (harness), unit tests, verify:fast
- [x] Before → After screenshots for the PR

## Review

- PR: #1344

- Docs and Sheets work ran as two parallel agents on the shared
  component, then merged and checked together.
- 960px: Docs keeps 28px buttons and folds from Numbered list on; Sheets
  folds image / validation / conditional formatting. 1200px+ folds
  nothing and hides ⋮. Phone paths render as before.
- Sheets' color palettes moved their open state into `CellColorPicker`:
  a toolbar-level state would open both the strip and the menu copy.
- No existing visual baseline renders these toolbars.

