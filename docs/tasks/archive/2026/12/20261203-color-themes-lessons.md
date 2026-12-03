# Color themes — lessons

- `.dark` is applied in a `useEffect`, not pre-paint; anything theme-shaped
  that must not flash needs its own inline script in `index.html`.
- The `inset` sidebar variant paints the outer wrapper with `bg-sidebar`, so
  "sidebar color" is really "window frame color" on most pages.
- Round 1 (self-review): clean, 0 blocking. Fixed minors: readableTextColor alpha fallback, first-render resolvedTheme, mode-picker reuses provider Theme/isTheme, sonner test context, mode checked-state test, Maple 4.39 carve-out recorded in design doc. Disputed: "core tests not run in CI" — verify:fast runs `pnpm core test`.
- verify:frontend:chunks blocked the push at 277/276: a before/after build diff showed only `IconDotsVertical` (an existing icon) re-hoisted by the graph change; bumped the cap with a recorded reason. Measure with a diff before bumping.
