# Lessons — keep gh-pages at a single commit

- Measure per ref before blaming a file type: `git rev-list --objects
  --disk-usage <ref> --not origin/main`. Images looked like the cause; built JS
  on `gh-pages` was.
- Check `.git/shallow` before quoting history numbers. The local clone was
  shallow on `gh-pages` and counted 496 commits; a fresh clone has 2,528.
- Pruning files in a commit bounds the published site, not the repository.
- `git worktree remove` refuses a worktree with staged changes, so a step that
  builds its commit with `commit-tree` needs `--force`.

- Once a branch keeps no history, a silent failure in the step that writes it is
  no longer recoverable. Re-read existing error handling with that in mind.

## Self-review rounds

- Round 1: nothing blocking from the panel or an independent reviewer. Fixed: a
  manifest read error hidden by a pipe, and no build SHA in the commit message.
