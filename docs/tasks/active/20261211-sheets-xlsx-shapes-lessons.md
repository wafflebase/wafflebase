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

## Self-review

- Impeccable `harden` on the shape layer: the canvas backing store was
  unbounded and could pass iOS Safari's 16.7M-pixel limit (blank paint), so
  it is now capped (fixed). Offscreen culling and keyboard focus are
  deferred; the image layer has neither.
- Round 1: correctness and security blocked. A malformed `shape.element`
  crashed the view, so the element is parsed defensively (fixed). Pictures
  uploaded to the public `/images` route, so they now use the workspace
  route, and are skipped without one (fixed). Minor: picture MIME came from
  the zip name, so it is now sniffed from the bytes (fixed). Found while
  fixing: the rotation fix leaked `x`/`y` into stored records (fixed).
