# Color themes — lessons

- `.dark` is applied in a `useEffect`, not pre-paint; anything theme-shaped
  that must not flash needs its own inline script in `index.html`.
- The `inset` sidebar variant paints the outer wrapper with `bg-sidebar`, so
  "sidebar color" is really "window frame color" on most pages.
