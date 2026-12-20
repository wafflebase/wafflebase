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
