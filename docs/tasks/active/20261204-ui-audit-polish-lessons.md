# UI audit polish — lessons

- Chromium screenshots hide WebKit-only layout bugs. The checkbox baseline
  drop only shows in WebKit; capture phone shots with Playwright `webkit`.
- Playwright's `env(safe-area-inset-*)` is 0, so notch bugs stay invisible.
  Override `--safe-top` / `--safe-bottom` with an injected style to see them.
- A full-screen phone dialog that pads its content by the safe area must
  move its absolute-positioned close button too, or the only exit lands
  under the status bar.

## Self-review

- Round 1 blocked on 5: invite tokens in `?returnTo=` escaped the
  capability redactor (fixed: path-valued params are redacted too); the
  row checkbox lost its 32px mouse hit area (fixed: `pointer-fine:` hit
  area); board export wiring untested (fixed: slot tests); settings history
  state wiped by a replace underneath (disputed twice: the replaces change
  the URL, and stepping back on close would re-land the chat on an old
  `?message=`).
- Window `popstate` listener order is not portable: WebKit runs a capture
  listener first, Chromium runs listeners in registration order. Never
  rely on beating react-router's listener.
