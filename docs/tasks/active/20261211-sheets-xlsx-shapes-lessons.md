# XLSX shape import — Lessons

## Inherited context

- Feasibility probe (2026-12-11): slides' DrawingML parser reads `xdr:*`
  objects unchanged; anchors, not `<a:xfrm>`, are authoritative; Excel's
  default shapes depend on `xdr:style` theme refs.

## Findings

- Parallel worktree agents need a contract commit to build against. Their
  fresh worktrees start at the base commit, not the feature branch, so each
  agent had to `checkout -B <branch> <contract sha>`. Put the contract SHA
  in the prompt.
- Fresh worktrees need `pnpm install`, lib `build`s and `prisma generate`
  before the pre-commit `verify:fast` can pass. A stale Prisma client or a
  stale slides `dist` fails it for reasons unrelated to the change.
- Timing-sensitive unit tests (core chat-markdown <20ms) flake while three
  agents build at once (load ~80). Wait for the load to drop and retry;
  never bypass the hook.
- The agents' "open issues" sections were where cross-part mismatches
  showed up (rotated-anchor swap, layout drift, the upload path). Read them
  before merging.
