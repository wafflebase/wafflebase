# Chat-First Workspace — Lessons

- Sidebar order and the landing page are separate: the order is an array in
  `use-workspace-nav-items.ts`, the landing is the `/w/:workspaceId` route.
  Reordering alone changes nothing a person sees on entry.

- Parallel worktree agents started on `main`, not the branch that held the
  design commit. Name the base commit explicitly in each agent brief.
- A shared harness test (`describeEditorChatPanel`) is where cross-editor
  behaviour belongs: adding the memory case there caught Slides, which
  keeps its own panel state and had silently skipped the feature.
- A stale Prisma client fails backend jest on a docs-only commit; run
  `prisma generate` after pulling schema changes before blaming the diff.
- Self-review round 1: test-adequacy blocked on `discussed` having only mocked-SQL tests; added a DB e2e (run on a scratch database) and mutation-checked it.
- Self-review round 2: all six lenses clean; loop stopped.
