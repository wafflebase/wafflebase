# @wafflebase/desktop

The Wafflebase desktop app: a [Tauri 2](https://tauri.app) shell that opens a
team's own Wafflebase deployment in a native window. It ships no editor code.
It loads the deployment's frontend from its URL, so the server decides which
version of Wafflebase people see, and a server upgrade needs no app release.
Sign-in runs in the system browser and comes back through the loopback + PKCE
flow the CLI uses. The design is
[docs/design/desktop-app.md](../../docs/design/desktop-app.md).

Status: Phase 0 + 1, plus the release half of Phase 2: signed and notarized
macOS builds and the in-app updater, published with every server release (see
[Releasing](#releasing)). The release is macOS-only for now: Windows builds and
is tested in CI but is not released until it is Authenticode-signed. Google
desktop sign-in, Authenticode for Windows and `test:webkit` in CI are still
open.

## Layout

| Path | What |
|------|------|
| `src/` | Bundled pages, plain HTML/CSS/JS: server picker (`index.html`), sign-in status (`signin.html`), sign-in handoff (`handoff.html`), unreachable server (`offline.html`) |
| `src-tauri/src/server.rs` | Server profile: URL validation, `server.json` in the app config dir |
| `src-tauri/src/connection.rs` | Reachability probe before a server is opened, retry backoff, the unreachable-server page's state (tested) |
| `src-tauri/src/navigation.rs` | Navigation, new-window and download policy (pure, tested) |
| `src-tauri/src/login.rs` | Loopback listener + PKCE, with the CLI's rules (tested) |
| `src-tauri/src/signin.rs` | Sign-in orchestration: providers check, browser, handoff |
| `src-tauri/src/zoom.rs` | View menu zoom: fixed levels, one per window (tested) |
| `src-tauri/src/tabs.rs` | Native window tabs and window restore (tested) |
| `src-tauri/src/close_guard.rs` | Unsaved-work check before a window closes and before Quit (tested) |
| `src-tauri/src/update.rs` | Updater: silent launch/daily check installed on quit; menu check with Restart Now / Later |
| `src-tauri/src/lib.rs` | Windows, hooks, menu, plugins, commands |
| `src-tauri/capabilities/local.json` | IPC for the bundled pages only |
| `src-tauri/src/push.rs`, `src-tauri/src/push/ios.rs` | iOS only: notification permission, APNs token hand-off to the frontend, notification taps (pure rules tested on the host) |
| `src-tauri/src/mobile_new_window.js` | iOS only: turns `window.open` and `target=_blank` links into navigations of the one window |
| `test/` | Node tests for the iOS new-window script, the iOS icon set and the iOS launch screen (`node --test`, run by `check`) |
| `scripts/flatten-ios-icons.swift` | Drops the alpha channel from the iOS icon set (`pnpm icon`, macOS only) |
| `scripts/launch-assets.mjs` | Writes the iOS launch screen colour, mark and wordmark into the asset catalog (`pnpm launch-assets`) |
| `scripts/wordmark-outlines.swift`, `scripts/wordmark.svg` | The launch wordmark as Fraunces glyph outlines, and the one-off script that extracts them (macOS) |
| `app-icon.svg` | Icon source; `pnpm icon` regenerates `src-tauri/icons/` |

## Prerequisites

- Rust stable (`rustup`), 1.90 or newer (`tauri` 2.12 requires it).
- macOS: Xcode Command Line Tools (`xcode-select --install`).
- Windows: the Microsoft C++ Build Tools and WebView2 (preinstalled on
  Windows 11). See Tauri's
  [prerequisites](https://tauri.app/start/prerequisites/).
- Node and pnpm as for the rest of the repository (`pnpm install` at the root
  installs the Tauri CLI).

## Commands

```bash
pnpm --filter @wafflebase/desktop dev          # run the app (debug build)
pnpm --filter @wafflebase/desktop build        # release bundles (.app/.dmg, NSIS)
pnpm --filter @wafflebase/desktop build:debug  # debug .app only, faster
pnpm --filter @wafflebase/desktop test         # cargo test
pnpm --filter @wafflebase/desktop lint         # cargo clippy -D warnings
pnpm --filter @wafflebase/desktop check        # page scripts, JSON config, iOS new-window script tests (the verify:self lane)
```

The debug bundle lands at
`src-tauri/target/debug/bundle/macos/Wafflebase.app`. `test` and `lint` are
not part of `pnpm verify:fast`: they need a Rust toolchain the other packages
do not. CI runs them in the `verify-desktop (macOS)` and
`verify-desktop (Windows)` jobs of `.github/workflows/ci.yml` whenever this
package changes, on the crate's `rust-version` (1.90): Windows because its
`cfg(windows)` code compiles nowhere else, which keeps that build ready for
the release it is held out of (see [Releasing](#releasing)). The macOS job
also runs clippy for the iOS simulator target, since a desktop-only API used
outside `cfg(desktop)` breaks only the iOS build. When GitHub has no runner
free, the job is cancelled and `verify-desktop-verdict` warns instead of failing
CI: that commit was not checked on that platform, so re-run the job before
relying on it. Linux runners cannot build
the crate without the WebKitGTK development libraries.

## Choosing a server

The app opens the official server, `https://wafflebase.io`, until another is
chosen, and it opens every server at `/login` (a signed-in user is sent on to
their documents from there).

The app menu's **Change server…** opens the picker, which asks for the
deployment's address, the one people open in a browser. It must be
`https://`, or `http://` on `localhost`, `127.0.0.1` or `[::1]`, the same rule
the backend applies before it offers desktop sign-in. The origin is saved to
`server.json` in the app config directory
(`~/Library/Application Support/io.wafflebase.desktop/` on macOS) and loaded
directly on later launches. **Use wafflebase.io** in the picker deletes that
file; the official server itself is never saved.

`WAFFLEBASE_DESKTOP_SERVER=<url>` overrides the saved server for one run,
without saving it. It is validated like the picker's input and ignored, with a
message on stderr, when invalid. Against a local `pnpm dev`:

```bash
WAFFLEBASE_DESKTOP_SERVER=http://localhost:5173 pnpm --filter @wafflebase/desktop dev
```

### When the server does not answer

Before the window loads a server (at launch, after picking one, after
cancelling sign-in, and on the picker's Cancel), the shell sends one `GET` to
its `/login` and loads it only once something answers. **Any** HTTP response
counts, a 4xx or 5xx or a redirect included (redirects are not followed); a
server that connects but is slow to answer counts too, and the webview waits
for it. Only a failure to connect does not: no DNS answer, refused, a TLS
failure (a captive portal), or no connection within 8 seconds. Only the
frontend origin is probed, never the backend.

If it does not answer, the window loads the start page once anyway: a Service
Worker from an earlier visit may boot the cached app, which shows its own
offline screen (design doc §10). The shell asks the page whether a worker
controls it; if none does, or nothing committed within 3 seconds, the window
shows `offline.html`: the server's address, a likely cause,
**Try again** and **Change server…**. The shell probes again after 2 s,
doubling to 30 s, and opens the server as soon as it answers; Try again and
the system coming back online (`online` event) probe at once and start the
backoff over. A first probe still running after 1.5 s brings the page up in
its "Connecting…" state, so the window is never blank meanwhile. Leaving the
page, changing server or closing the window stops the probing.

A connection that drops after the server's page has loaded is the web app's
business (its sync-status chip and reconnect), not the shell's. To try the
page, point the app at a port nothing listens on:

```bash
WAFFLEBASE_DESKTOP_SERVER=http://127.0.0.1:59321 pnpm --filter @wafflebase/desktop dev
```

## Links and windows

Links to another site open in the system browser, and so does the docs site
under `/docs` on the server's own origin. Links within the app stay in the
window; ones that ask for a new window open as a tab of their window on
macOS (another app window elsewhere), titled after the page.

The shell adds these menu items:

| Menu | Item | Shortcut |
|------|------|----------|
| App menu (macOS; File elsewhere) | Settings…: the focused window to the frontend's `/settings`, by a client-side route change; with changes that have not synced it asks first, since that change bypasses the page's navigation guard and unmounts the document. On a bundled page (connecting, sign-in, handoff, offline, the picker) it only raises the window, so a sign-in or connection in flight is never cancelled; with no server chosen it shows the picker | Cmd+, (macOS); none elsewhere |
| App menu (macOS; File on Windows) | Quit (Exit on Windows): asks first when a page has unsaved work (below) | Cmd+Q (macOS) |
| File | New Tab: a tab of the focused window at the server's root (a new window outside macOS) | Cmd/Ctrl+T |
| File | New Window: another app window at the server's root (focuses the picker when no server is chosen) | Cmd/Ctrl+N |
| File | Copy Link, Open in Browser: the focused window's page, only when it is on the frontend origin | None (Cmd/Ctrl+Shift+C copies formatting in Docs) |
| View | Back, Forward, Reload | None (Cmd+[ / Cmd+] indent in Docs, Cmd+R fills right in Sheets) |
| View | Zoom In, Zoom Out, Actual Size: 50% to 300%, per window, reset when it closes | None (Board zooms its canvas on Cmd/Ctrl+= / - / 0) |
| Window | Minimize, without its Cmd+M (Slides' new slide); Bring All to Front (macOS) | None |
| Help | Wafflebase Help: `https://wafflebase.io/docs/` in the system browser | None |

A menu accelerator wins over the page, so an item gets one only when no
editor uses the key. Copy Link writes the clipboard from Rust (`arboard`); no
page gets a clipboard permission or capability for it.

Cmd/Ctrl+, is Docs' subscript on the web. On a Mac the menu takes Cmd+, for
Settings… and Docs offers Ctrl+Cmd+- instead; on Windows and Linux Settings…
has no accelerator, so Ctrl+, stays subscript.

### Tabs and restore

On macOS every window shares one tabbing identifier, so windows can be tabs
of one another (View › Show Tab Bar, Window › Merge All Windows, the tab
bar's +). A window built without the identifier would turn tabbing off for
the whole app, so every window goes through `build_window`. Open windows and
tabs on the frontend are saved to `session.json` in the app's config folder
whenever they change (page load, title change, a window opening or closing)
and at quit, only on routes that carry no capability
(`/`, `/documents`, `/settings`, `/templates`, `/w/…` and the editors'
`/d/ /s/ /p/ /n/ /b/ /f/ /q/`) and without query string, fragment or
`user:pass@`, so no share, invite or template token or credential reaches
the file. A save that would leave no window (the last window closed, or a
quit with none open) keeps the file, so closing every window and quitting
still reopens the last windows. The first time the main window shows one of
those routes they reopen (a launch on `/login` waits for sign-in), at most
20 tabs, and only for the same server.
Numbered windows (`window-N`) keep no saved frame, since their numbers
restart every launch.

### Window lifecycle

- **Closing the last window does not quit on macOS.** The app stays in the
  Dock and menu bar (`RunEvent::ExitRequested` with `code: None` is
  prevented); clicking the Dock icon (`RunEvent::Reopen`), a second launch
  or Settings… opens a new main window on the chosen server (or the picker),
  and New Window still opens one at the server's root. Windows and Linux quit when the last window closes.
- **Unsaved work.** Before a window on the frontend closes, the shell asks
  the page `window.__wafflebaseHasUnsavedWork()` (the page gets no IPC, so
  it is a plain function the frontend defines) and, when it returns `true`,
  confirms "You have changes that haven't synced yet. Close anyway?". Quit
  asks every window at once and confirms once. A page without the
  function, one that throws, or one that does not answer within 1.5 s is
  taken as clean. The predefined Quit/Exit items end the app without an
  event the shell can stop (`terminate:` reaches tao's
  `applicationWillTerminate`, straight to `RunEvent::Exit`), so the menu's
  Quit is the shell's own item, which exits with `app.exit(0)`. Quitting
  from the Dock's menu, at logout or at shutdown still goes through
  `terminate:` and is **not** guarded. Choosing another server in the
  picker (it closes every other window) and **Change server…** (it replaces
  the main window's page) ask the same way first; on Cancel nothing changes
  and the picker shows why. A downloaded update installs on
  every way out (`RunEvent::Exit`).
- **Drops and background sync.** Every window turns off Tauri's drag-drop
  handler, so files dragged in from Finder reach the page's own HTML5 drop
  handlers (Tauri's drop events need IPC the frontend lacks), and turns off
  WebKit's background throttling, so a hidden or minimized window keeps its
  realtime sync (honored on macOS 14+; WebView2 and WebKitGTK ignore it).

Back and Forward have three more ways in, none a shortcut: the frontend's
header buttons (shown when the page sees the shell's marker, the platform
is not iOS and the window is wider than phone width), mouse buttons 4/5
(handled by the frontend; both ask before leaving unsent edits), and on
macOS the trackpad's two-finger swipe, which the shell turns on in every
window's WKWebView (`allowsBackForwardNavigationGestures`). The native title
bar stays: an overlay one would need `data-tauri-drag-region`, which uses IPC
the server's origin does not get.

## Sign-in

The frontend's sign-in link (`<backend>/auth/github` with no `mode`) is
intercepted, never followed in the window, when the frontend's own `/login`
page follows it in the same window. The same link anywhere else (a hyperlink
in a sheet, a new window) goes to the system browser like any other link:

1. `GET <backend>/auth/providers` must report `desktop.github === true`.
   Without the field the window says the server is too old for desktop
   sign-in; with `false` it says the server has it turned off (no https
   sign-in address, or no `COOKIE_SECURE=true` behind a TLS proxy). On
   Windows `desktop.windowsOrigin === false` also stops it here: that server
   refuses `http://tauri.localhost`, the origin this app's webview hands off
   from, so the sign-in could only fail at the last step.
2. A listener starts on `127.0.0.1:<random>` with a fresh nonce and PKCE
   verifier, and the system browser opens its single-use
   `http://127.0.0.1:<port>/launch/<token>`, which redirects to
   `<backend>/auth/github?mode=desktop&port&nonce&challenge`.
3. On a valid callback the browser tab says "Return to Wafflebase", the app
   window comes to the front and loads `handoff.html`, which takes
   `{ backend, code, verifier, returnTo }` once from the `take_handoff`
   command and POSTs them as a form to `<backend>/auth/desktop/session`. The
   backend sets the session cookies on that response and redirects to the
   frontend, at the sign-in link's `returnTo` path when it carried one.

The login page's "Continue with Apple" link (`<backend>/auth/apple`, shown
where the server has Sign in with Apple configured) is intercepted by the
same rule and runs the same three steps: step 1 reads `desktop.apple`
instead of `desktop.github` (absent: too old; `false`: Apple not configured
or no https), and step 2 redirects to
`<backend>/auth/apple?mode=desktop&port&nonce&challenge`. The backend ends
an Apple sign-in in the same PKCE-bound code, so the handoff is unchanged.

Starting another sign-in cancels the running one. If the window sign-in
started in was closed meanwhile, the handoff runs in the main window (or any
open one). If the backend's redirect leaves the chosen server (its
`FRONTEND_URL` is another address), the window shows that as the failure.

On iOS (`cfg(mobile)`, see [iOS](#ios)) there is no listener, since iOS
suspends the app while Safari is in front. Step 1 reads `mobile.github`
(or `mobile.apple` for Sign in with Apple)
instead (absent: the server is too old for mobile sign-in; `false`: turned
off, for the same reasons as desktop). Step 2 opens
`<backend>/auth/<github|apple>?mode=mobile&nonce&challenge` in the system browser
directly, with the same nonce and PKCE generators, and the backend redirects
to `wafflebase://auth/callback?code&state` (or `?error&state`), the
loopback callback's query on the app's scheme. `mobile_signin.rs` accepts
exactly one such deep link, and only while a sign-in is waiting: scheme,
host and path must match exactly, each parameter may appear once, and
`state` must equal the nonce (constant-time compare). Anything else is
refused and the wait goes on; the first accepted link spends the nonce, so a
replay or a second app's copy finds nothing pending. Step 3 is unchanged.
Another app can register the same scheme and intercept the redirect
(RFC 8252 §8.1), but the code is useless without the verifier, which never
leaves the app. If iOS terminates the app mid-sign-in, the nonce goes with
it, the callback is dropped, and the user signs in again.

## Security notes

- **No IPC for the remote origin.** `capabilities/local.json` has no `remote`
  section. In Tauri 2, a request from an origin that is not the app's own
  (`tauri://localhost`, `http(s)://tauri.localhost`) is refused unless a
  capability lists it under `remote.urls`, for app commands as well as plugin
  commands (`Webview::on_message` checks the ACL whenever the origin is not
  local). On top of that, `build.rs` declares an app manifest, so even the
  bundled pages reach only the commands the capability grants. No plugin
  permission is granted to any page: the opener is used from Rust only.
- **Navigation policy** (`navigation.rs`): the frontend origin stays in the
  window, bundled pages are allowed (exactly `tauri://localhost` on macOS and
  Linux, `http://tauri.localhost` on Windows), and every other http(s) origin
  goes to the system browser. New windows to the frontend open as app windows
  with the same policy; others go to the browser. `blob:` documents are
  allowed only when the frontend minted them; `data:`, `file:` and custom
  schemes are refused. The bundled pages are served with
  `frame-ancestors 'none'`, so no page can frame them.
- **Sign-in is taken over only from the login page.** A `/auth/github` link
  starts desktop sign-in only as a same-window navigation from the frontend's
  `/login` route, against the link's origin. Without that rule a
  collaborator's hyperlink to `https://evil.example/auth/github` would run
  sign-in against `evil.example`, which then holds the nonce and could drive
  the loopback callback itself, and would cancel a real sign-in in progress.
  The frontend reaches `/login` by client-side routing, which fires no
  page-load event, so the window's URL is read after the navigation is
  cancelled rather than tracked from page loads. That leaves a narrow race,
  accepted: a foreign link clicked just as the window itself moves to
  `/login` is taken over. The link cannot be required to be on the frontend
  origin, because the backend may have its own (`VITE_BACKEND_API_URL`).
- **The backend origin has to be secure.** A sign-in sends the PKCE verifier
  and the one-time code to the login link's origin, which the server picker
  never saw (it validates the frontend URL). So `is_secure_origin` requires
  `https://`, or `http://` on a loopback literal, the same rule the picker
  applies: a plaintext remote backend's sign-in link goes to the system
  browser instead, and `signin::start` refuses it again before the listener
  opens, so no other caller can start a cleartext exchange.
- **The handoff POST is one-shot.** The only other origin a window may load is
  `<backend>/auth/desktop/session`, once, in the window running the sign-in.
  If that window then finishes loading anything that is neither the frontend
  nor a bundled page (the backend should answer with a redirect to the
  frontend), the sign-in fails and the window shows the error page instead of
  leaving a foreign page on screen without an address bar. When the backend
  shares the frontend's origin, the shell allows that origin anyway, so the
  one-shot rule is the backend's alone: a code redeems once.
- **Loopback listener** (`login.rs`): the CLI's rules unchanged. It binds
  `127.0.0.1` only; the launch link works once, for a `GET` (then `410`; a
  `HEAD` gets `405` and leaves it unspent); `/callback` accepts only `GET`
  with `state` equal to the nonce (constant-time compare), and refuses
  anything else with `403` without ending the wait; a `Host` that is not a
  loopback literal on this port is refused; it gives up after five minutes.
- The PKCE verifier lives in memory and reaches the webview only through the
  one-shot `take_handoff` command, never a URL. The authorization URL never
  reaches a child process's argv: the browser is handed the launch link.
- Downloads go to the Downloads folder under the suggested name, reduced to
  its last path component, with ` (1)`, ` (2)`… added instead of overwriting.
  On iOS they go to the app's `Documents`, which `UIFileSharingEnabled` and
  `LSSupportsOpeningDocumentsInPlace` in `Info.plist` show in the Files app
  (On My iPhone › Wafflebase). Each download the frontend starts ends with
  one `wafflebase:download-finished` event in its window, `detail: { url,
  success }` (a refused one, `success: false`, at once); the saved path is
  never sent. The marker's `downloadEvents: true` tells the frontend to
  wait for it.

Known limits: on macOS the navigation hook cannot tell a subframe navigation
from a top-level one (wry passes only the URL), so the policy applies to both.
The frontend's only iframes are same-origin. The backend must redirect to the
same frontend origin the app was pointed at (its `FRONTEND_URL`), or the
post-sign-in redirect opens in the system browser.

## Smoke testing

Two debug-build-only hooks let the whole sign-in run without clicking the
window. Both are compiled out of release builds (`#[cfg(debug_assertions)]`).

| Variable | Effect |
|----------|--------|
| `WAFFLEBASE_DESKTOP_BROWSER=<executable>` | The sign-in launch URL is opened by running `<executable> <launch-url>` instead of the system opener. Only the launch URL; external links still use the opener |
| `WAFFLEBASE_DESKTOP_SMOKE_SIGNIN=<backend origin>` | The first time the main window finishes loading the server's frontend, sign-in starts against that backend, through the same code path as an intercepted `/auth/github` navigation |
| `WAFFLEBASE_DESKTOP_SMOKE_SIGNIN=click:<backend origin>` | Exercises the intercept itself: on each frontend load, a script signs out once if a session survived (`POST <backend>/auth/logout`), waits for `/login`, and clicks the page's own GitHub link, so the navigation goes through the same-window `/login` rule |

Debug builds also print one line per step on stderr (`[wafflebase-desktop]`
prefix): navigations and their decisions (without query strings), providers
checked, listener port, callback accepted or refused (with the reason), handoff
page loaded. They never print the nonce, verifier, code or launch token.

Example, with a stand-in browser that follows the redirects:

```bash
cat > /tmp/fake-browser.sh <<'EOF'
#!/bin/sh
exec curl -sS -L -o /dev/null "$1"
EOF
chmod +x /tmp/fake-browser.sh

WAFFLEBASE_DESKTOP_SERVER=http://localhost:5173 \
WAFFLEBASE_DESKTOP_SMOKE_SIGNIN=http://localhost:3000 \
WAFFLEBASE_DESKTOP_BROWSER=/tmp/fake-browser.sh \
  src-tauri/target/debug/bundle/macos/Wafflebase.app/Contents/MacOS/wafflebase-desktop
```

`curl` cannot click the backend's confirmation page, so against a real backend
the stand-in browser has to do that step itself, or point at a fake backend
that redirects straight to the callback.

## iOS

The same crate builds the iOS app, one universal app for iPhone and iPad
(iOS 16.4 or later). It is live on the App Store
(<https://apps.apple.com/app/id6842273939>, app id `6842273939`; version
0.6.22 as of 2026-12-10). Tauri sets
`cfg(mobile)` for iOS and Android targets and `cfg(desktop)` otherwise, and
`lib.rs` compiles out what only a desktop has:

| Desktop only | Why, and what iOS does instead |
|--------------|--------------------------------|
| App menu (Settings…, Change server…, Check for Updates…, New Window, Copy Link, Open in Browser, Back/Forward/Reload, zoom) | iOS has no app menu. The picker is reached from **Change server…** on the unreachable-server page, on a failed sign-in, and in the frontend's account menu, which shows it only when the marker says `platform: "ios"` and navigates to `tauri://localhost/index.html` (the navigation policy lets any page open a bundled page in its own window) |
| Updater and its dialogs | The App Store updates the app |
| Single-instance, window-state | iOS runs one instance with one full-screen window |
| Extra app windows | A link that asks for a new app window loads in the one window |

The desktop-only plugins sit under a `cfg(not(any(target_os = "android",
target_os = "ios")))` dependency table in `Cargo.toml`, so the iOS build does
not even compile them. Everything else, the navigation policy, the
reachability probe and the bundled pages, is shared; bundled pages are served
from `tauri://localhost` as on macOS.

Sign-in returns on the custom URL scheme `wafflebase://auth/callback`, since
iOS has no loopback listener to return to. `tauri-plugin-deep-link` (iOS and
Android only) registers the scheme from `plugins.deep-link` in
`src-tauri/tauri.ios.conf.json`, which the CLI merges over `tauri.conf.json`
for iOS builds; the plugin's build script writes it into
`gen/apple/wafflebase-desktop_iOS/Info.plist` (`CFBundleURLTypes`) on every
build. It is deliberately not a universal link: a self-hosted deployment
cannot serve an `apple-app-site-association` for this app's id.

The iOS app's bundle identifier is `io.wafflebase.app`, its App Store
product, set for iOS builds only by `identifier` in `tauri.ios.conf.json` and
in the Xcode project (`project.yml` and the generated `.pbxproj`, which Xcode
builds from); the desktop app keeps `io.wafflebase.desktop`. Its
`server.json` lives in its own container, under
`Library/Application Support/io.wafflebase.app/`. `lib.rs` tests pin both ids.

Every page gets the shell's marker, `window.__WAFFLEBASE_DESKTOP__ =
{ version, platform }`, with `platform` one of `"ios"`, `"macos"`,
`"windows"` or `"linux"`; the frontend shows iOS-only UI for `"ios"`.

`src-tauri/gen/apple/` is the Xcode project `tauri ios init` generated
(XcodeGen `project.yml`, the generated `.xcodeproj`, `Info.plist`,
entitlements, the app icon set); its own `.gitignore` keeps build output
(`build/`, `Externals/`, `xcuserdata/`) out. The app icon set comes from
`app-icon.svg` through `pnpm icon`: `tauri icon --ios-color "#FFF8F0"` paints
the tile's own cream behind the mark, full bleed, and
`scripts/flatten-ios-icons.swift` rewrites the set without an alpha channel,
which App Store Connect requires of the 1024px marketing icon even when it is
opaque (`test/ios-app-icon.test.mjs` checks). `pnpm icon` also rewrites
`icons/icon.icns` with new bytes; leave it out of a commit that changes no
icon.

`LaunchScreen.storyboard` draws the logo lockup on `#FFFFFF` (dark
`#09090B`): the Facet mark, 72pt, with the "Wafflebase" wordmark 16pt below
it, the pair centred on the safe area (the mark 26pt above its centre). Its
`LaunchBackground` colour set and the `LaunchMark` (light `#B8651A`, dark
`#E08A3A`) and `LaunchWordmark` (light `#2A1E12`, dark `#FBF6EC`) vector
PDFs come from `src/mark.svg` and `scripts/wordmark.svg` through
`pnpm launch-assets`, which writes byte-identical files on every run;
`test/ios-launch-screen.test.mjs` fails when they or the storyboard drift.
No font exists at launch, so the wordmark is outlines: Fraunces 500, `opsz`
144, 30pt, -0.025em, set by `scripts/wordmark-outlines.swift` from the
Fraunces file under `packages/frontend/tests/visual/fonts/` in its CSS line
box (36pt tall), with the font's kerning and the baseline where Chromium puts
it. iOS caches launch screens: after changing one, delete the
app from the device or simulator before checking it.

`gen/apple/wafflebase-desktop_iOS/PrivacyInfo.xcprivacy` is the privacy
manifest, a resource of the app target:

- No tracking, no tracking domains.
- Collected data, for the official server at wafflebase.io (a self-hosted
  server collects for its own operator, not for this app): email address,
  name and user ID (the account), photos or videos and other user content
  (documents and uploads), emails or text messages (chat and direct
  messages) and device ID (the APNs token stored for push), all linked to
  the user, for app functionality;
  product interaction (Google Analytics, when the deployment sets
  `VITE_GA_ID`) for analytics, and crash and performance data (Sentry, when
  it sets `VITE_SENTRY_DSN`) for app functionality, both unlinked. None is
  used for tracking. The App Store privacy labels must say the same.
- Required-reason APIs: file timestamps only, `C617.1` (files inside the app
  container). The release binary imports `stat`, `fstat` and `lstat`, which
  Rust's `std::fs` calls for metadata (`Path::exists` in the download
  dedupe, the size hint in `fs::read_to_string` for `server.json`, directory
  creation). It imports no `mach_absolute_time` (Rust's `Instant` uses
  `clock_gettime`, not on Apple's list), no `statfs`/`statvfs`, and references
  no `NSUserDefaults`, `systemUptime` or volume-capacity keys. WebKit and the
  other system frameworks are Apple's and declare their own. Recheck after a
  dependency upgrade on a release simulator build:
  `nm -u <app>/Wafflebase | grep -E '_(f|l)?stat|mach_absolute|statv?fs'` and
  `strings -a <app>/Wafflebase | grep -E 'UserDefaults|systemUptime|Capacity'`.

Prerequisites, on top of the desktop ones: full Xcode (not only the Command
Line Tools) with the iOS platform and a simulator runtime matching its SDK
(Xcode › Settings › Components, or `xcodebuild -downloadPlatform iOS`), the
Rust targets, and XcodeGen and CocoaPods, which `tauri ios init` installs
with Homebrew when they are missing:

```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
brew install xcodegen cocoapods
pnpm --filter @wafflebase/desktop tauri ios init     # only to regenerate gen/apple
pnpm --filter @wafflebase/desktop ios:dev            # run on a simulator or device
pnpm --filter @wafflebase/desktop ios:build:sim      # debug build for the Apple-silicon simulator
cargo check --manifest-path packages/desktop/src-tauri/Cargo.toml --target aarch64-apple-ios-sim
```

A device build signs with team `WRGGVTC2RN`, set as `bundle > iOS >
developmentTeam` in `tauri.ios.conf.json` (the CLI writes it into the
project as `DEVELOPMENT_TEAM`); `APPLE_DEVELOPMENT_TEAM` overrides it. The
simulator needs no team.

`Info.plist` (and `project.yml`, which XcodeGen rewrites it from) sets
`ITSAppUsesNonExemptEncryption` to false: the app's only encryption is the
OS's TLS (`reqwest` with `native-tls`, which is Security.framework on iOS,
and WebKit), so App Store Connect asks no export-compliance question per
build. A dependency that brings its own cryptography (rustls, ring,
OpenSSL) reopens that answer.

### Push notifications

`src-tauri/src/push.rs` (iOS only) gets the device an APNs token and routes
taps; the server decides what to send and sends it.

- **Permission** is asked once the user is signed in, never at launch: a
  few seconds after a frontend page loads in the main window, if the window
  is still on the frontend and off `/login` (the frontend routes on the
  client, so the URL is polled for up to 20 s). The system prompt shows
  once; on later runs the same request answers silently, and a yes
  registers with APNs again.
- **The token** (lowercase hex) is handed to the page only while the main
  window is on the chosen server's frontend origin, when it arrives and
  after every frontend page load:
  `window.__WAFFLEBASE_APNS__ = { token, environment }` plus a
  `wafflebase:apns-token` `CustomEvent` with the same `detail`. The frontend
  registers it with its server. `environment` is the signing profile's:
  `sandbox` when the bundle's `embedded.mobileprovision` says
  `aps-environment` `development` (every debug build, and a release build
  signed for development) or on the simulator, `production` for an ad hoc
  profile that says so or with no profile at all (App Store, TestFlight).
- **Only to a server that can push.** A release build hands the token
  (and asks for permission) only on the official server, `wafflebase.io`,
  plus any origin in the comma-separated `WAFFLEBASE_PUSH_ORIGINS` set at
  build time; a debug build, on every server. Pushing to this app takes the
  APNs key of the team that ships it, so another server could not use the
  token, only learn it, and a known token is enough to register the device
  under another account on the official server.
- **A tap** opens `<frontend origin><path>` from the payload's `path` when it
  starts with `/` but not `//` and stays on that origin, otherwise the
  frontend's root. It waits for the main window to show the frontend, so a
  tap that launched the app opens once the server has answered.
  Notifications that arrive while the app is open show as banners.

There is no plugin: the notification center's delegate and the two
`UIApplicationDelegate` callbacks APNs answers on are added to tao's app
delegate at runtime in `src/push/ios.rs`, with the `objc2` bindings tao and
wry already link. The delegate is set in `setup`, which runs inside
`didFinishLaunchingWithOptions:` only because the app declares no scene
manifest (a test pins that); set later, a cold-start tap is lost.

The `aps-environment` entitlement is `development` in
`wafflebase-desktop_iOS.entitlements` (and in `project.yml`, which XcodeGen
writes over it on every `tauri ios build`). A release needs no second file:
exporting an archive for App Store Connect re-signs the app with the
distribution profile, whose `aps-environment` is `production`. Both profiles
need the App ID's Push Notifications capability.

To try it on a simulator, sign in (or point `WAFFLEBASE_DESKTOP_SERVER` at a
page that leaves `/login`), allow notifications, then send a payload:

```bash
echo '{"aps":{"alert":{"title":"Hi","body":"Open a sheet"},"sound":"default"},"path":"/s/<id>"}' \
  | xcrun simctl push booted io.wafflebase.app -
```

Real delivery from a server needs the APNs key configured on the backend.

### Releasing to the App Store

The iOS app is not part of the GitHub release; it is built and uploaded by
hand on a Mac with the distribution certificate and the App Store profile
for `io.wafflebase.app` (Xcode › Settings › Accounts, team `WRGGVTC2RN`).

```bash
pnpm --filter @wafflebase/desktop tauri ios build --export-method app-store-connect
```

- `CFBundleShortVersionString` is the app version (the repository's, bumped
  by the release). `CFBundleVersion` is a plain integer build counter,
  `bundle > iOS > bundleVersion` in `tauri.ios.conf.json`; the CLI writes
  it into the bundle and into the checked-in `Info.plist`, and
  `project.yml` carries the same value so XcodeGen agrees. App Store
  Connect refuses an upload whose `CFBundleVersion` is not higher than the
  last one for that app version, compared as up to three integers.
- **Every upload, bump `bundleVersion` by 1** in `tauri.ios.conf.json`,
  `project.yml` and `Info.plist` (a `lib.rs` test keeps them equal), and
  commit the bump. It may reset when the app version changes, but keeping
  it monotonic is simpler. The first TestFlight upload used `0.6.21`; `2`
  sorts after it.
- Do not pass `--build-number`: the CLI appends it to the app version
  (`0.6.21.N`, four integers, more than Apple allows) and writes that into
  the checked-in `Info.plist`.
- The CLI prints where the `.ipa` landed (under
  `src-tauri/gen/apple/build/`). Upload it with Transporter (Mac App Store
  app): sign in with the team's Apple ID, add the file, Deliver. The build
  appears in App Store Connect › TestFlight after processing, usually
  within an hour.
- Or upload from the archive with the Xcode account instead of Transporter:
  `xcodebuild -exportArchive -archivePath
  src-tauri/gen/apple/build/wafflebase-desktop_iOS.xcarchive
  -exportOptionsPlist <plist> -exportPath <dir> -allowProvisioningUpdates`
  with a plist of `method` `app-store-connect`, `destination` `upload`,
  `teamID` `WRGGVTC2RN`, `signingStyle` `automatic` and
  `manageAppVersionAndBuildNumber` false. Either way Xcode › Settings ›
  Accounts must hold the team's Apple ID: automatic signing fetches the
  distribution certificate and the App Store profiles (app and share
  extension) from it.
- Re-run the required-reason API scan above on a release build after any
  dependency upgrade, and keep the App Store privacy labels matching the
  manifest.
- From April 2027 App Store Connect accepts only builds made with Xcode 27
  and the iOS 27 SDK (Apple raises the floor every spring); update Xcode on
  the release Mac before then.

## Releasing

The app has no release of its own. It carries the repository's version and
ships in the same GitHub release as the server: publishing `vX.Y.Z` runs
`.github/workflows/desktop-release.yml` next to the Docker and npm publishes,
which builds a universal macOS `.dmg` (signed, notarized, stapled) and its
updater package, and attaches them to that release with `latest.json`.
Installed apps poll `releases/latest/download/latest.json` and install new
versions silently when they quit; the download link is:

```
https://github.com/wafflebase/wafflebase/releases/latest/download/Wafflebase_universal.dmg
```

**macOS only, for now.** The Windows NSIS build is not Authenticode-signed, so
SmartScreen would warn every new user; the first public release leaves it out
rather than ship that. It keeps compiling in `verify-desktop (Windows)`.
Bringing it back is a `windows` job in the release workflow, a
`windows-x86_64` entry in `latest.json`, its upload, and the download links on
the homepage, in the docs and here — `scripts/test/desktop-release.test.mjs`
pins the macOS-only set, so it is edited in the same change.

The why is in [desktop-app.md §7](../../docs/design/desktop-app.md#7-release).

### In the release procedure

- The version bump covers `packages/desktop/package.json`,
  `src-tauri/Cargo.toml` and the `wafflebase-desktop` entry in
  `src-tauri/Cargo.lock` (`tauri.conf.json` reads `package.json`).
  `scripts/test/desktop-release.test.mjs` fails until all three match the
  root `package.json`.
- Publishing starts the `desktop-release` run with no further approval;
  watch it (about half an hour, mostly notarization). Until it finishes the new release has no installers
  and no `latest.json`; a failure there does not affect the server image.
- Then open the `.dmg` on a Mac that has never run the app (a dev build
  leaves its server in `server.json`, which the release reads too).
  Gatekeeper shows only its one-time "Apple checked it for malicious
  software and none was detected" confirmation; `spctl -a -vv` says
  "Notarized Developer ID".

### The `desktop-release` Environment

Deployment branches and tags: `v*` tags only, and no required reviewers, so a
release ships the app as unattended as Docker and npm. A release runs the
workflow file at the tagged commit, so a tag on a commit that edits the file
could drop its agent-App guard. What stops that is the repository ruleset
**Release tags: admins only**: creating, moving or deleting a `v*` tag needs
the admin role, which the agent App does not have, so the Environment's
secrets reach only a commit a maintainer tagged. **Keep that ruleset, and
never give the App a bypass on it.** If either changes, put a required
reviewer back on this Environment first.

| Name | Kind | Value |
|------|------|-------|
| `APPLE_CERTIFICATE` | secret | `base64 -i <developer-id>.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | secret | The `.p12` password |
| `APPLE_SIGNING_IDENTITY` | variable | `Developer ID Application: Youngteac Hong (WRGGVTC2RN)` |
| `APPLE_API_KEY_ID` | secret | App Store Connect Team API key ID (role: Developer) |
| `APPLE_API_ISSUER` | secret | Its issuer ID |
| `APPLE_API_KEY_P8` | secret | The `.p8` file's contents |
| `TAURI_SIGNING_PRIVATE_KEY` | secret | The updater minisign private key (file contents) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | secret | Its password |

**The updater key cannot be replaced.** Its public half is compiled into every
installed app, which refuses any package it did not sign. Keep an offline
backup; losing it means every user reinstalls by hand.

**The Developer ID certificate expires yearly** (the current one on
2027-12-26). Before then, issue a new *Developer ID Application* certificate
(G2 Sub-CA) from a CSR whose key never enters a keychain
(`openssl genrsa` + `openssl req -new`), bundle it as a `.p12` with
`openssl pkcs12 -export -legacy` (the runner's `security import` reads the
legacy format), and replace the two `APPLE_CERTIFICATE*` secrets. Apps
already signed keep running: the signature is timestamped.

### Testing an update locally

Build the current version and a higher one against a local manifest, without
touching the shipped endpoint, by merging a config at build time (once with
`"version"` omitted, once with it set). The updater package is off in the base
config, so a plain `build` needs no updater key; releases turn it on with
`src-tauri/tauri.release.conf.json`, and so does this:

```bash
cfg='{"version":"99.0.0","bundle":{"createUpdaterArtifacts":true},"plugins":{"updater":{"endpoints":["http://127.0.0.1:8765/latest.json"],"dangerousInsecureTransportProtocol":true}}}'
TAURI_SIGNING_PRIVATE_KEY=... TAURI_SIGNING_PRIVATE_KEY_PASSWORD=... \
  pnpm --filter @wafflebase/desktop tauri build --bundles app -c "$cfg"
```

Serve the newer `Wafflebase.app.tar.gz` and a `latest.json` naming it from
`127.0.0.1:8765`, then run the older build. It fetches the manifest and the
package at launch without a word; quit it and the bundle on disk is the new
version. **Check for Updates…** instead shows the Restart Now / Later prompt.
