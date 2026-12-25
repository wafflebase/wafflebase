# Lessons: sheets charts on the slides chart engine

- A chart field that lists columns has four places to join besides the type:
  column shift/move, the `handleUpdateChart` whitelist in `sheet-view.tsx`, the
  worksheet shape migration's clone, and `parseChart` in the backend.
- Look at data labels with real currency values in a default-size chart. The
  harness's three-digit samples hid that labels covered each other.
- The engine's automatic axis may start above zero (as Office does). Sheets
  charts always started at zero, so the adapter sets it.
- The visual lane timed out twice at `networkidle` before I measured it. The
  first guess (other builds running) was wrong: on Apple silicon the container
  is emulated, and the first load alone takes about a minute.
- State that points into data (a tooltip's hit) has to keep the data it points
  into. An effect that clears it runs after a render with the newer data, and
  that render crashed when a collaborator deleted the hovered row.
- Compare a replaced renderer at its edges, not only on a full table: one row
  (no line to draw), a formatted x column (text where a number is needed).
- Importing from the slides barrel loaded the whole slides editor. An import
  graph of the built chunks shows it; the size of the chunk itself does not.

## Review

- Round 1: three independent reviewers (engine and adapter; model, API and
  docs; editor UI and bundle). All confirmed findings fixed: empty one-row
  line charts, wrong scatter x for formatted numbers, slides editor loaded by
  sheet charts, `null` lists after shape migration, unnormalized column lists,
  a dead "Right axis" checkbox, tooltip lost on touch, blur after zoom,
  duplicate accessible names, stale docs. Not fixable here: an old open client
  does not shift the new column lists when it inserts a column.
