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
