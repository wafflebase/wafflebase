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
