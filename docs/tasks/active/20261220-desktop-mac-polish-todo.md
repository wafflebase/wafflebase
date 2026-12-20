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
- [ ] App menu: `Settings…` (Cmd+,) after About → focused window to
      `<frontend>/settings`; on the bundled page → server picker
- [ ] Closing the last window keeps the app running (`ExitRequested` +
      `prevent_exit`, macOS); Dock click reopens (`RunEvent::Reopen`);
      Cmd+Q and the updater's install-on-exit still work
- [ ] `disable_drag_drop_handler()` so Finder drops reach the page
- [ ] Unsaved-work guard on window close and Quit (contract:
      `window.__wafflebaseHasUnsavedWork?.()`), if Tauri can read the result
- [ ] Background throttling disabled so hidden windows keep syncing
- [ ] Window menu: Bring All to Front; Help menu with a docs link
- [ ] Rust tests, README

### Lane B — native tabs (`packages/desktop`, new tabs module)
- [ ] `tabbing_identifier` on every window
- [ ] File › New Tab (Cmd+T) joins the focused window's tab group
- [ ] In-app `window.open`/`target=_blank` open as a tab of the opener
- [ ] Restore open windows/tabs on relaunch; window-state not confused by
      sequential labels

### Lane C — frontend and editors
- [ ] Docs subscript Mac alt chord + shortcut catalogs/tests
- [ ] `window.__wafflebaseHasUnsavedWork` exposed from sync status
- [ ] Hidden editor textareas: `autocorrect/autocapitalize off`,
      `spellcheck=false`
- [ ] Desktop shell: suppress WebKit context menu outside inputs/selection

### Lane D — docs
- [ ] `docs/design/desktop-app.md` update
- [ ] User guide: desktop shortcuts, tabs, settings

## Verification
- [ ] `pnpm verify:fast`, desktop `check`/`test`/`lint`
- [ ] Debug build runs: Cmd+,, Cmd+T, close-last-window, Dock reopen
- [ ] `/self-review`, PR

## Review

(fill in at the end)
