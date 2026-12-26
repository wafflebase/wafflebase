---
name: fix-and-merge
description: "Fix one or more reported problems, ship them as a single PR, and squash-merge it once CI and review pass. User-invoked only, because it merges to main."
argument-hint: "[--no-merge] <problem>, <problem>, …"
disable-model-invocation: true
---

# Fix and Merge

Problems to fix, as the user typed them:

$ARGUMENTS

This skill only orders the existing procedures and settles what they leave
open. Invoking it authorizes the merge, under the gate in step 5 and for this
PR only. `--no-merge` stops before step 6.

## 1. Fix the scope

- Write the numbered problem list into `docs/tasks/active/<task>-todo.md`.
  That list is what "all" means; a defect found on the way is reported, not
  added.
- Find the root cause of each problem before editing. Ask first only when a
  fix needs a design decision that is hard to reverse.
- Work on a fresh branch from `origin/main`. If the checkout holds another
  branch's work, use a worktree.

## 2. Fix

- One problem, or several that touch the same files: do it yourself, in order.
- Two or more problems with disjoint files: one subagent each, in parallel,
  each in its own worktree. The brief carries the root cause, the files it may
  touch, and the done condition. Backend e2e needs a scratch database per
  agent. Merge the branches into the PR branch and read every diff.
- Each fix starts with a test that fails for the reported reason. Check the
  real behavior too, not only the test.

## 3. Review, then open one PR

- Run `/self-review` (`.claude/commands/self-review.md`).
- Open the PR with the `ship-pr` skill, steps 1–2. The body lists every
  problem with its cause and fix; one that was not fixed goes under Known
  limitations.

## 4. Get it through CI and review

- Comment `@claude review` once the PR is up. An ordinary branch gets no
  review otherwise, so silence is not approval.
- Check each finding against the code: fix it, or answer in its thread with
  file:line evidence. After a fix that changes behavior, ask for a new review.
- Archive the task (`ship-pr` step 5) before the last CI run.

## 5. Merge gate

Record the PR's head SHA (`gh pr view <N> --json headRefOid`). All of these
must hold for that SHA:

- `verify-self`, `verify-browser` and `verify-integration` are green;
- a review ran, and every blocking finding is fixed or answered;
- no human reviewer has requested changes, and no thread is left unanswered;
- the PR contains nothing outside the problem list.

Stop and ask instead of merging when `/self-review` still blocks after its last
round, when the same check fails twice for the same reason, or when a human
objects. Never weaken a test or a check to pass the gate.

## 6. Merge

Follow the `maintainer-merge` skill, adding `--match-head-commit <sha>` with
the SHA from step 5: `--admin` skips the checks that would otherwise catch a
push made in between. If it refuses, go back to step 5.

`--admin` may stand in for the missing approval of your own push, never for a
failed or pending check. Then confirm the PR reads `MERGED` and report the
merge commit, what each fix was, and anything left open.
