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
- Round 2: blocked on untested arrow visibility gating (clicks happened in
  states where the arrow is hidden). jsdom applies no Tailwind, so the test
  now pins the CSS contract (each arrow hidden by default, shown only for its
  own edge's data-overflow states) and clicks each arrow only where it shows.
  Real class generation checked once with a throwaway Tailwind build.
- Round 3 (bound reached, no round 4): fixed invisible arrows catching taps
  on fine-pointer touch laptops (inert until hover). Disputed "CSS contract
  test is self-referential": it fails if gating classes are dropped or
  swapped; only Tailwind compilation is outside jsdom, checked by a
  throwaway build. Carried to the PR body.
- UI checks: Impeccable not run and no phone Before→After captured; phone
  renders arrows `display:none` (coarse pointer), only the edge fade is new.
