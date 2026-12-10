# UI release checks in the harness

Wire Impeccable's "check the work before release" step
(https://impeccable.style/designing/) into the existing review flow. The four
commands (`audit`, `clarify`, `harden`, `polish`) are already committed under
`.claude/skills/impeccable/`, but nothing routes a UI diff to them, and the
review panel's six lenses all read code, not the rendered interface.

## Scope

- Conditional, not a gate: only when the branch changes UI. No new panel lens,
  no pre-commit/pre-push check (cost and false-positive noise).
- Pick checks by what changed, not all four every time.
- Reports are evidence; a hands-on pass (narrow screen + keyboard) is still
  required.

## Items

- [x] `.claude/commands/self-review.md`: add a "UI changes" section — pick
      checks by change type, run in report mode, triage like panel findings.
- [x] `.claude/skills/ship-pr/SKILL.md`: PR body records which UI checks ran;
      pre-merge smoke includes narrow-screen and keyboard-only passes.
- [x] `.claude/rules/ui-design.md`: point at the self-review UI section.
- [x] `pnpm verify:fast` green.

## Review

Docs-only harness change; no runtime code touched.
