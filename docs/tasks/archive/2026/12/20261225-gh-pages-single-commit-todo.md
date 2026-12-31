# Keep gh-pages at a single commit

## Problem

A full clone downloads about 700 MB, and 494 MB of that is `gh-pages`: 2,528
commits of built JS. The cleanup step prunes the tree, but every past build
stays reachable through history. Deploys run several times a day, so it grows
with every merge. PR screenshots (`assets/pr-*`) are about 14 MB in total.

## Plan

- [x] Cleanup step pushes its pruned tree as one parentless commit, with
      `--force-with-lease` against the commit it read
- [x] Fetch `gh-pages` at depth 1 in that step
- [x] `scripts/test/ghpage-cleanup.test.mjs`: run the real step against
      throwaway repositories
- [x] Run the step against a local copy of the real branch
- [x] Update `docs/design/docs-site.md` and `MAINTAINING.md`
- [x] After merge: check the deploy leaves one commit and the site serves.
      Checked 2026-12-31: `gh-pages` is `4bc30c7ae` (deploy of `da69f4193`)
      with no parent, and `/` and `/docs/` answer 200.

## Decisions

- Not the Deploy action's `force_orphan`: it drops the assets kept for clients
  holding a cached `index.html`.
- Not a move to `actions/deploy-pages`: retention would need a new home for
  the previous two builds, for the same size win.
- Existing clones do not shrink on their own; they need a fetch, reflog expiry
  and `git gc`.
