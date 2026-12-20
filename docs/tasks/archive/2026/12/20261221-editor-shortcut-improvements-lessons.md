# Editor shortcut improvements — lessons

- Parallel implementers in one working tree work if each owns disjoint
  paths and none runs state-changing git. Give a shared module (core keymap)
  to exactly one agent and route other audits' findings on it to that agent.
- A core matcher change breaks other packages' tests that encoded the old
  behaviour (Shift+5 without shiftKey, Ctrl+Alt+© off a Mac). After the
  core owner finishes, rerun every editor's suite, not just its own.
- Audits that only diff catalog vs runtime find little; the real bugs were
  in event flow: bubbling past menus, repeats, IME, physical-key fallback on
  non-US layouts, and chords the surface swallows but cannot serve.
- Correction (user caught it): a subagent's doc edit replaced the whole
  slides design doc with ~15k copies of one paragraph, and I committed it
  unseen. Before committing subagent output, read `git diff --cached --stat`
  and stop on any file with an outsized line count.
- `git add docs packages` swept two untracked task files from unrelated
  work into the PR. Stage explicit paths (or `git add -u` plus the new files
  the agents named), never a broad directory, when the tree has untracked
  files that are not yours.
