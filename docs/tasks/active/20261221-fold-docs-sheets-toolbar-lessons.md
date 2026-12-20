# Lessons — fold Docs/Sheets toolbars

- A viewport breakpoint (`useIsMobile`) says nothing about an embedded
  toolbar: the homepage demo iframe is 960px wide inside a wide window.
  Measure the toolbar's own width instead.
- Every top-level child of a `ToolbarOverflow` strip must be a laid-out
  box: a bare `display: none` input measures as width 0 and the fold
  arithmetic cannot place it. Wrap it with its trigger.

## Self-review

- Round 1: all lenses approved, no blocking findings. Fixed the Docs
  image input sitting bare in the fold strip (nit) and the design doc's
  PR #3 status row (minor). Deferred: closing a control's open popup when
  it folds on resize, shared "More" message source, Notes toolbar.
- UI check: keyboard (Tab into ⋮ → first folded control, Esc returns
  focus to ⋮ with a visible ring) and 393px (phone toolbars unchanged).
- Round 1 also blocked on test-adequacy: the Docs "Page setup outside
  the strip" test was vacuous (Radix portals dialogs anyway) and neither
  host exercised the folded state. Added `tests/helpers/fold-geometry.ts`
  and folded-state tests: one named Page setup dialog, one color palette,
  the single file input clicked from the menu copy.
- Count dialogs by name in folded tests: the ⋮ popover is a `dialog` too.
- Round 2: blast-radius blocked on More fonts' dialog living inside the
  strip. Not a defect (per-instance state; verified in the browser and
  by a new test) but the "dialogs at the toolbar root" comment was wrong;
  corrected it and disputed with evidence.
- UI check: `/impeccable audit` 17/20, no P0/P1; detector clean on both
  surfaces at 960×540.
- Round 3: clean (rebuttal overturned, all six lenses pass). Fixed one
  non-blocking finding — the user guides now mention the narrow-window ⋮
  menu; the rest go to the PR's Known limitations.
- Pre-push `verify:frontend:chunks` failed at 349/348: moving a module to
  `components/` and giving it more lazy importers splits it into its own
  chunk. Main was already at the cap; measured the before/after chunk
  diff (only `toolbar-overflow`, 3.4 kB, not eager) and bumped to 353 with
  a reason. Check chunk count before pushing a shared-module move.
- A ~6 min pre-push hook can outlive the idle SSH connection git opened
  before it ("Connection to github.com closed by remote host"): the hook
  passes but nothing lands. Push with
  `GIT_SSH_COMMAND="ssh -o ServerAliveInterval=30"` and confirm with
  `git ls-remote`.
- One pre-push run failed on an unrelated teardown flake: all tests
  passed, but `tests/app/docs/editor-undo-selection.test.ts` left a
  spell-dictionary import running after jsdom teardown. Read the
  "Unhandled Errors" block before assuming a test of yours broke.
