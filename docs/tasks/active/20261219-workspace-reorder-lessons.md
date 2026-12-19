# Workspace Reorder — Lessons

- The workspace list's first row is load-bearing: about ten call sites
  use `workspaces[0]` as the fallback/landing workspace. Any change to the
  list order changes where `/` lands.
- Every per-workspace query key starts with `["workspaces", …]`, so a bare
  `cancelQueries`/`invalidateQueries({ queryKey: ["workspaces"] })` hits
  documents, folders and invites too. Touch only the list: `exact: true`.
- dnd-kit's TouchSensor listens on the touched element, not the document
  (touch events keep their start target); tests must fire moves there.
- Browser automation's one-shot drag cannot drive dnd-kit (no intermediate
  moves); step the mouse events. Its key calls can also move focus between
  calls, so check `document.activeElement` before blaming the component.
- The grip's `aria-label` leaked into the row's accessible name ("Alpha
  Reorder Alpha"); name the row explicitly when nesting a labelled control.

## Self-review

- Round 1: blocked on correctness (drop cancelled every `["workspaces"]`-
  prefixed query) and test-adequacy (no mouse/touch drag test). Fixed both:
  `exact: true` on cancel/invalidate, plus mouse, touch and exact-key tests.
- Round 2: blocked on test-adequacy (the PUT /workspaces/order contract was
  tested on neither side). Added an HTTP-level controller spec (route,
  global ValidationPipe, `order` not read as an id) and a client test for
  `reorderWorkspaces`.
- UI check (`/impeccable polish`, findings first; 393px and keyboard-only
  done in the browser): the 40px touch grip grew workspace rows 44→52px,
  out of rhythm with "New workspace" — pulled it into the row padding
  (`pointer-coarse:-my-1`); the dragged row's shadow vanished on the dark
  menu surface — added a `ring-border` hairline. Both re-shot and fixed.
- Round 3 (the bound): blocked on correctness (a drag the menu closed on
  left `draggingRef` set — the switcher outlives Radix's content, so Escape
  stopped closing the menu) and security (`@ArrayUnique` is O(n²) and runs
  even when `@ArrayMaxSize` fails, over up to a 25MB body). Fixed both: a
  `ClearOnUnmount` inside the content resets the flag (test fails without
  it); duplicates are left to the service's O(n) Set check. No round 4 —
  the fixes were not re-reviewed by the panel; noted in the PR.
- class-validator does not short-circuit: every decorator runs even after
  an earlier one fails, so a cheap bound does not protect an expensive check.
- A heredoc ends a `&&` chain at its terminator line: commands after `EOF`
  run regardless of what failed before it.
