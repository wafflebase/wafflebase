# Keyboard Shortcut Usability — Lessons

- Match chords on `e.key` only when it is a Latin letter or digit; Option
  (macOS) and Shift rewrite `e.key` (`µ`, `©`, `&`), and so do non-Latin
  layouts, so those need the physical `e.code`. Hand-built test events
  (`{ key: '7', shiftKey: true }`) hide the bug — build them as a browser
  would (`{ key: '&', code: 'Digit7', shiftKey: true }`).
- `@wafflebase/core` tests run in Node with no jsdom; DOM-shaped helpers
  are tested with `EventTarget` fakes.
- Narrowing Mod to strict ⌘ on a Mac changes every `!isModPressed(e)`
  "is this typing?" gate: Ctrl+letter stopped counting as a modifier and
  started typing into cells. A typing gate wants "⌘ or Ctrl held" on every
  platform, not strict Mod.

## Self-review

- Round 1: correctness + blast-radius blocked on the sheets type-to-edit
  rule (Mac Ctrl+letter opened the cell editor). Fixed with
  `hasCommandModifier` and a regression test. Also hid the hold-hint chip
  on screens with nothing to badge (impeccable harden pass).
- Round 2: correctness (slides arrows on a range slider nudged the
  element: the shared text-entry check excludes range/checkbox inputs, so
  slides now treats every INPUT as owning its keys), test-adequacy (no test
  for paste-as-plain of an internal copy; added), blast-radius (Mod+B
  sidebar toggle dropped from viewers and forms; re-enabled there). Also
  hid menu shortcut text on touch screens (`pointer-coarse`).
- Round 3 (the bound): test-adequacy (notes re-registers a filtered
  `defaultKeymap` with no test over a default key; added one for
  Alt+ArrowDown and for Mod-/ reaching the host), blast-radius
  (`platform.test.ts` relied on `vi.resetModules` re-evaluating the core
  sniff; it now calls the pure `detectMac`). Fixed after the round; no
  fourth round was run.
- `scripts/agent-arms/hunt-ui.test.mjs` pins every optional `on*` prop of
  the sheets `formatting-toolbar.tsx` to the hunt rubric's "unwired
  controls" list; a new optional toolbar prop fails `verify:self` (not
  `verify:fast`). A control rendered only when its prop is passed is
  absent in the harness, so it goes on the test's exemption list instead.
