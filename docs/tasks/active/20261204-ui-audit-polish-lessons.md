# UI audit polish — lessons

- Chromium screenshots hide WebKit-only layout bugs. The checkbox baseline
  drop only shows in WebKit; capture phone shots with Playwright `webkit`.
- Playwright's `env(safe-area-inset-*)` is 0, so notch bugs stay invisible.
  Override `--safe-top` / `--safe-bottom` with an injected style to see them.
- A full-screen phone dialog that pads its content by the safe area must
  move its absolute-positioned close button too, or the only exit lands
  under the status bar.
