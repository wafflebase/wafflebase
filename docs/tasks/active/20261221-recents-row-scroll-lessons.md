# Lessons — recents row scroll

- Search `components/ui` for an existing affordance before writing a hook:
  `useOverflowEdges` already did edge detection for the toolbars.
- The row renders `null` below three documents, so a mount-only effect in
  the row itself can miss the list; put the hook in a child that mounts
  with the list.

## Self-review log

- Round 1: blocked on stale edge state (content changes not observed),
  reimplementing `useOverflowEdges`, and untested start edge. Fixed all three:
  reuse the shared hook + `data-overflow` mask classes in a `RecentsStrip`
  that mounts with the list, arrows shown by CSS `peer-data` variants, and a
  test covering end/both/start and paging both ways.
