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
- Round 2 did not run (account usage limit, HTTP 429); its rerun counted as
  round 3, the bound.
- Round 3 blocked on 6: invite links auto-accepted on landing, now a
  one-click forced join through `returnTo` (fixed: the page asks before
  joining); the primitives' 44px `::after` overlapped options in dense
  lists (fixed: only the documents row widens its box); the General-form
  test never touched the slug (fixed); BoardView's export handoff untested
  (fixed: extracted `useBoardExportHandoff` and tested it); the settings
  history-state finding was upheld twice and goes to a human in the PR.
- A widened hit area belongs to the caller that knows its neighbours, not
  to a primitive used in dense lists.
