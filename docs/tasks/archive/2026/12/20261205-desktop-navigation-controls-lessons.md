# Desktop navigation controls — lessons

- The deployment's pages have no IPC by design, so any UI that needs the
  shell (drag regions, clipboard writes from a gesture-less eval) must live
  in the native menu or work with plain web APIs.
- A Tauri menu or webview callback must not build a window inline: it
  deadlocks WebView2 on Windows. Spawn it, as `on_new_window` already does.
- Before giving a shell menu item an accelerator, check every editor's
  shortcut catalog: a menu accelerator wins over the page.
- New navigation controls must go through the app's navigation guard, not
  `history.*` directly: the guard only patches `navigator.push`, so anything
  else silently skips the unsent-edits prompt.
