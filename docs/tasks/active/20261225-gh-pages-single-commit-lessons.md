# Lessons — keep gh-pages at a single commit

- Measure per ref before blaming a file type: `git rev-list --objects
  --disk-usage <ref> --not origin/main`. Images looked like the cause; built JS
  on `gh-pages` was.
- Check `.git/shallow` before quoting history numbers. The local clone was
  shallow on `gh-pages` and counted 496 commits; a fresh clone has 2,528.
- Pruning files in a commit bounds the published site, not the repository.
- `git worktree remove` refuses a worktree with staged changes, so a step that
  builds its commit with `commit-tree` needs `--force`.

## Self-review rounds
