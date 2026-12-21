# Recents row: drop the native horizontal scrollbar

The documents home's "Recent" card row overflows slightly at desktop widths
(six cards at a 10rem minimum), so mouse users saw a system scrollbar under
it.

- [x] Hide the native scrollbar on the row
- [x] Fade whichever edge still has cards beyond it
- [x] Pointer-only arrow buttons on hover that page the row
- [x] Keep arrows out of the tab order and accessibility tree
- [x] Unit test for fade, arrows, and paging
- [x] /self-review (3 rounds, bound reached)
- [x] PR #1348

## Review

Self-review ran 3 rounds. Fixed: stale edge state and duplicate hook
(reused `useOverflowEdges`), missing start-edge tests, arrow visibility
contract, invisible arrows catching taps. Disputed one test-adequacy finding
(see PR body).

