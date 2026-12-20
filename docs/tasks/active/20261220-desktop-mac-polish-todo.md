# Desktop Mac Polish — Todo

Lessons: [20261220-desktop-mac-polish-lessons.md](./20261220-desktop-mac-polish-lessons.md)

Make the macOS desktop shell (`packages/desktop`, Tauri 2.12.7) behave like a
Mac app. Sources: four parallel research reports (shell audit, multi-tab
options, Apple HIG checklist, web-wrapper pitfalls), 2026-12-20.

## Decisions

- **Cmd+, opens Settings** by navigating the focused window to the
  frontend's `/settings` page (maintainer's choice). On the bundled server
  picker page it opens the picker instead.
- Docs subscript keeps `Mod+,` on the web, and Mac gains `Ctrl+Mod+-`
  (Pages' chord) because the shell menu claims Cmd+, first.
- Multi-tab uses **native NSWindow tabs** (`tabbing_identifier`), not a
  custom tab strip or in-app SPA tabs: least code, most native, and every
  window already goes through `build_window`.
- Notifications/badge, macOS deep links, Print, multi-account: out of scope
  (need an IPC design decision); listed as follow-ups.

## Lanes (run in parallel)

### Lane A — shell lifecycle and menus (`packages/desktop`, lib.rs)
- [x] App menu: `Settings…` (Cmd+,) after About → focused window to
      `<frontend>/settings`; on the bundled page → server picker
- [x] Closing the last window keeps the app running (`ExitRequested` +
      `prevent_exit`, macOS); Dock click reopens (`RunEvent::Reopen`);
      Cmd+Q and the updater's install-on-exit still work
- [x] `disable_drag_drop_handler()` so Finder drops reach the page
- [x] Unsaved-work guard on window close and Quit (contract:
      `window.__wafflebaseHasUnsavedWork?.()`), if Tauri can read the result
- [x] Background throttling disabled so hidden windows keep syncing
- [x] Window menu: Bring All to Front; Help menu with a docs link
- [x] Rust tests, README

### Lane B — native tabs (`packages/desktop`, new tabs module)
- [x] `tabbing_identifier` on every window
- [x] File › New Tab (Cmd+T) joins the focused window's tab group
- [x] In-app `window.open`/`target=_blank` open as a tab of the opener
- [x] Restore open windows/tabs on relaunch; window-state not confused by
      sequential labels

### Lane C — frontend and editors
- [x] Docs subscript Mac alt chord + shortcut catalogs/tests
- [x] `window.__wafflebaseHasUnsavedWork` exposed from sync status
- [x] Hidden editor textareas: `autocorrect/autocapitalize off`,
      `spellcheck=false`
- [x] Desktop shell: suppress WebKit context menu outside inputs/selection

### Lane D — docs
- [x] `docs/design/desktop-app.md` update
- [x] User guide: desktop shortcuts, tabs, settings

## Verification
- [x] `pnpm verify:fast`, desktop `check`/`test`/`lint`
- [x] Debug build runs: Cmd+,, Cmd+T, close-last-window, Dock reopen
- [x] `/self-review` (3 rounds, bound reached), PR

## Review

- Four lanes ran in parallel: A (lifecycle/menus), C (frontend) and D
  (docs) in the main checkout on disjoint files, B (tabs) in its own
  worktree, cherry-picked after; the one lib.rs conflict was two additive
  blocks in `build_window` and the `Destroyed` arm.
- Quit had to become a custom item: the predefined one is `terminate:`,
  which skips `ExitRequested`, so no guard can run. Dock › Quit and logout
  still skip the unsaved-work check (documented).
- Settings navigates client-side (pushState + popstate) instead of a full
  load. That alone does not keep unsynced edits: the route change unmounts
  the document and bypasses the frontend's navigation guard (it wraps the
  router's push). So the shell runs its unsaved-work check for that window
  first (`OPEN_SETTINGS` prompt) and navigates only on Open Settings or a
  clean page (CodeRabbit).
- Session restore moves to a surviving window when the main window closed
  during sign-in; otherwise `tabs.restore` stayed set and every later save,
  the exit one included, was skipped (CodeRabbit).
- The context-menu guard keeps WebKit's menu over links too (Copy Link,
  Open Link in New Window).
- Debug build verified by driving the app menus, with the config folder
  backed up and restored around it: the App menu shows Settings…, which
  lands on /settings in place; File › New Tab joins the window's tab bar;
  View and Window gain the system tab commands and Bring All to Front;
  Help › Wafflebase Help exists; File › Close All leaves the process
  running with an empty session; reopening the app opens a window; Quit
  with two tabs writes both to session.json and relaunch restores both,
  with the selected tab in front.
- Not exercised at runtime: the unsaved-work dialog, Finder drops, the
  context-menu guard, text substitution in sheets cells, and the Cmd+,
  keystroke itself (the item was pressed through the menu).
