# Desktop Mac Polish — Lessons

Todo: [20261220-desktop-mac-polish-todo.md](./20261220-desktop-mac-polish-todo.md)

## Lessons

- **Tauri turns native tabbing off app-wide by default.** Any window built
  without `tabbing_identifier` calls
  `setAllowsAutomaticWindowTabbing(false)`, which is global, so one stray
  window disables tabs for all. Route every window through `build_window`.
- **A menu accelerator beats the page.** Adding Cmd+, to the native menu
  silently steals Docs' subscript inside the shell; audit editor keymaps
  before claiming any chord.

## Self-review rounds

- Round 1: 7 blocking. Fixed 6: server switch closed windows after the
  frontend changed so the guard saw no frontend page (now confirms first);
  Settings… on a bundled page could cancel sign-in (now only raises);
  `answer` and the editor-input attributes got tests; session.json kept
  capability URLs (now an allowlist, no query/fragment); Settings took
  Ctrl+, on Windows/Linux (now macOS only). Disputed 1 (empty session at
  Exit) with crate source and the debug-build Quit/relaunch run.
- **Lesson: ordering inside a state change matters for guards.** A check
  that classifies windows by "is it on the frontend" must run before the
  frontend URL changes, or every window looks safe to close.
- Round 2: 5 blocking, all fixed. The Exit rebuttal was upheld (not
  re-raised). New: closing the last window wrote an empty session (now
  never overwrites with zero windows); session URLs kept userinfo (now
  stripped); close/quit latches could stick if the dialog task died (now a
  drop guard; deliberately no wall-clock timeout, since a lost callback
  looks like a dialog the user is still reading); a Node test now executes
  the Rust-held JS strings and pins the shell↔page hook name.
- **Lesson: a contract that crosses languages needs a test that reads both
  sides.** Rust substring-matching its own JS string proves nothing about
  whether the page defines that name.
- Round 3 (last): 2 major + minors. Fixed both majors (session kept fresh
  on page load and title change; restore waits for a restorable main-window
  page instead of firing on /login) and the cheap minors (selected tab
  after a failed open, hidden-tab fallback show, one Quit item, no
  re-navigation for a query-only difference). Rebuttals upheld (not
  re-raised). Bound reached; remaining minors go to the PR as known
  limitations.
