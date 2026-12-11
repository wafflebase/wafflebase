# Desktop navigation controls

The desktop app's window has no toolbar or address bar. Back, Forward and
Reload exist only in the View menu with no shortcuts (they would collide with
editor shortcuts), so most people never find them, and there is no way to
share the link of the page you are on or to work in a second window.

## Decisions

- Keep the native title bar. An overlay title bar needs a drag region, and
  the deployment's origin deliberately gets no IPC (`capabilities/local.json`),
  so `data-tauri-drag-region` cannot work there.
- Back/Forward buttons are rendered by the frontend in `SiteHeader`, which
  every app page and editor shares, only inside the desktop shell
  (`window.__WAFFLEBASE_DESKTOP__`, not iOS). Shared-link pages
  (`app/shared/*`) have their own header and get no buttons; mouse side
  buttons, the swipe and the View menu still work there.
- No new keyboard accelerators that collide with the editors' shortcut
  catalogs; prefer trackpad swipe and mouse back/forward buttons.

## Items

- [x] Shell: trackpad back/forward swipe on macOS (WKWebView
      `allowsBackForwardNavigationGestures`)
- [x] Shell: File/View menu items — New Window, Copy Link, Open in Browser,
      Zoom In / Zoom Out / Actual Size
- [x] Frontend: Back/Forward buttons in `SiteHeader` in the desktop shell,
      disabled when there is nowhere to go
- [x] Frontend: mouse buttons 4/5 navigate back/forward in the desktop shell
- [x] Frontend: "Open in new window" on document list items
- [x] Docs: `docs/design/desktop-app.md`, `packages/desktop/README.md`,
      documentation site
- [x] Verify: cargo test + clippy, frontend tests, `pnpm verify:fast`
- [x] PR (#1246)

## Review

- Shell (`packages/desktop/src-tauri`): swipe gestures on every macOS window;
  File menu New Window (Cmd/Ctrl+N), Copy Link, Open in Browser; View menu
  Zoom In / Zoom Out / Actual Size (per window, 50%-300%, `zoom.rs`). Copy
  Link and Open in Browser act only on frontend-origin pages
  (`navigation::shareable_url`); the clipboard is written from Rust
  (`arboard`), so no IPC or capability was added. Accelerators checked
  against the catalogs: only Cmd/Ctrl+N is free (Cmd/Ctrl+Shift+C copies
  formatting in Docs; Cmd/Ctrl+= / - / 0 zoom Board's canvas).
- Frontend: `DesktopNavigation` (history tracking + mouse buttons 4/5) at
  the app root, `DesktopHistoryButtons` in `SiteHeader` (desktop shell, not
  iOS, not phone width), and "Open in new tab/window" in the document row
  menu (hidden in the iOS app).
- Tests by the implementing agents: desktop `pnpm test` 133 passed, clippy
  `-D warnings` clean, `pnpm check` 9/9, `cargo fmt --check` clean, iOS sim
  check build clean; frontend vitest 483 files / 4596 tests passed, lint
  clean, no new `tsc` errors in touched files.
- Docs: `desktop-app.md` §5 gains a menu/accelerator table, the three
  menu-less Back/Forward paths and why the native title bar stays; §4 and
  §10 note the new same-origin `window.open` and what the marker gates.
  The desktop README lists the menu items; the documentation site's
  `start/desktop.md` covers the arrows, swipe, mouse buttons, New Window,
  Copy Link / Open in Browser and zoom. `verify-entropy.mjs` passes and the
  documentation site builds.
- Review: File > New Window built its window inside the menu callback, which
  deadlocks WebView2 on Windows; it now spawns like `on_new_window` does.
  Re-run: desktop test 133 passed, clippy and check clean, iOS sim check
  clean, frontend 4596 tests passed, `pnpm verify:fast` passed.
- Not yet verified: none of it has been tried in a running app (swipe,
  clipboard, zoom persistence across page loads, menu order on Windows and
  Linux). New Window skips the reachability probe the main window
  gets. Whether WebKitGTK navigates on mouse side buttons itself (double
  back) is unchecked.
- PR review (CodeRabbit): the header arrows and mouse side buttons called
  `history.back()` directly and skipped the "Leave without saving?" guard.
  `GuardRegistry` gained `traverse(delta)`, which asks the guards before
  `navigator.go`; both controls use it. Docs now note phone width hides the
  arrows and that Copy Link works on the server's own sign-in page.
- Second CodeRabbit pass: without the Navigation API, Forward forgot later
  entries on a reload; the fallback's furthest index now lives in
  `sessionStorage`. Noted that shared-link pages keep their own header.
