---
title: desktop-app
target-version: 0.7.1
---

# Desktop App

## Summary

A Tauri 2 shell, `packages/desktop`, that opens a team's own Wafflebase
deployment in a native window. The app ships no editor code: it loads the
deployment's frontend from its URL, so the server a team runs decides which
version of Wafflebase they see. Sign-in leaves the window for the system
browser and comes back through the loopback + PKCE flow the CLI already uses
([cli.md](cli.md) §3.1). The returned code is redeemed by a new endpoint that
sets the ordinary session cookies inside the webview. The app is built for
macOS and Windows; the first public release ships macOS only, and Windows
follows once its installer is Authenticode-signed (§7).

Tauri was chosen over Electron because the web app already edits well in
Safari. The main cost of Tauri, running on WebKit on macOS, is one the
product already pays. In return the app is a fraction of Electron's size, and
the remote origin gets no native API at all by default. The comparison is in
[Alternatives Considered](#alternatives-considered).

### Goals

- Install one app and point it at any Wafflebase deployment. It opens the
  official server by default; a server picker in the app menu switches to any
  other, remembers the choice and can switch back.
- Keep the app independent of server upgrades. The shell carries no frontend
  code, so a self-hosted server upgrading does not need a new app release, and
  an old app keeps working against a new server.
- Sign in with GitHub and Google without loading either provider's login page
  inside the webview.
- Expose no native API (Tauri IPC) to the remote origin.
- Cover the desktop basics: standard menus and shortcuts, remembered window
  state, multiple windows and native tabs, external links in the system browser, downloads
  saved to disk, single instance, auto-update, signed and notarized builds.
- Release for macOS and Windows. macOS first: the first public release is
  macOS-only, and Windows joins it once Authenticode signing is chosen (§7).
- Open the app's UI with no network, and say plainly that it is offline,
  rather than showing a blank window (§10).
- Build the same shell for iOS, sharing the server picker, navigation policy
  and handoff, with a sign-in that survives the app being suspended (§11).

### Non-Goals

- **Offline reading and editing.** The UI opens offline (§10); documents do
  not. Persisting Yorkie documents locally is deferred in
  [sync-status.md](sync-status.md) and is needed on the web as much as here.
  §10 lays out the follow-ups. Once a document is open, the desktop app
  behaves exactly like a browser tab when the connection drops.
- **Editing local files without a server.** Opening an `.xlsx` and editing it
  in place is a different product from a client for a server.
- **Bundling the frontend into the app.** See Alternatives Considered.
- **Linux in the first release.** WebKitGTK is the weakest of the three
  engines for canvas performance and IME (ibus/fcitx). It is added after it is
  verified on its own.
- **File associations, deep links, `wafflebase://` share links opening in the
  app.** These come after the first release and need a design for routing a
  link to the right server.
- **Mobile beyond a spike.** The same shell builds for iOS (§11) with its
  sign-in moved to a custom-scheme callback, but an App Store release waits on
  the review questions §11 lists. Android is not planned; the web app already
  has mobile views.

## Proposal Details

### 1. Package layout

```text
packages/desktop/
├── package.json          # @wafflebase/desktop (tauri CLI scripts)
├── src/                  # Bundled pages: picker, sign-in status, handoff, unreachable server
└── src-tauri/
    ├── tauri.conf.json
    ├── capabilities/
    │   └── local.json    # IPC for the bundled pages only
    └── src/
        ├── main.rs
        ├── lib.rs        # Windows, webview hooks, menus, commands
        ├── server.rs     # Server profile: URL validation, persistence
        ├── connection.rs # Reachability probe, retry backoff, offline page (§2)
        ├── navigation.rs # Pure navigation and download decisions (§4)
        ├── zoom.rs       # View menu zoom levels, per window (§5)
        ├── signin.rs     # Sign-in state machine (§3)
        └── login.rs      # Loopback listener + PKCE (§3)
```

The webview shows two kinds of content:

| Content | Origin | IPC |
|---------|--------|-----|
| Server picker, sign-in status, handoff page, unreachable-server page | Bundled (`tauri://localhost` on macOS, `http://tauri.localhost` on Windows) | `get_server`, `set_server`, `use_official_server`, `login_status`, `cancel_login`, `take_handoff`, `connection_status`, `retry_connection` |
| The deployment's frontend | The team's server | **None** |

The remote origin is granted no capability. Everything the desktop needs from
it (intercepting sign-in, opening external links, saving downloads) is done
from the native side by watching navigations, so the frontend needs no
`window.__TAURI__` checks. The frontend's few desktop-only touches (§5, §10)
read a marker the shell injects; none of them calls into the shell.

### 2. Choosing a server

The app opens the official server, `https://wafflebase.io`, until someone
picks another, since that is where most people sign in. A team on its own
deployment uses **Change server…** in the app menu, which opens the bundled
picker. The picker asks for the deployment's URL, the frontend origin users
already visit. The URL must be `https://`, or `http://` on a loopback host for
local development. That is the same rule the backend applies before it offers
CLI sign-in (`cliLoginAvailable()`), and §3 depends on it. The shell saves the
origin as the server profile and loads it; **Use wafflebase.io** deletes the
profile. The official server is never written to the profile, so "no
profile" keeps meaning "the official server" if its address changes. One
server per app instance is enough for the first release; preconfiguring a
server for a managed fleet (MDM) is later work.

The app opens a server at `/login`, not at `/`: signed out, `/` is the
marketing homepage. `/login` sits under the frontend's `PublicRoute`, which
already sent a signed-in visitor on to `/` (and from there into their
workspace), so a signed-in launch lands on their documents on any server. This
release adds only that it honours a same-site `returnTo` first.

The origin chosen here has to be the server's own address, the one its
backend redirects to after sign-in (`FRONTEND_URL`). An alias or a `www.`
variant signs in fine but the backend's final redirect then leaves the app's
origin, goes to the system browser, and the handoff page reports that it was
not sent back.

The backend can be on a different origin from the frontend: the Docker image
is backend-only, and the frontend is built against `VITE_BACKEND_API_URL`. The
shell never needs to be told the backend origin. API calls are `fetch`es,
which the navigation policy does not touch. The one top-level navigation to
the backend, the sign-in link, carries its origin in the URL (§3).

#### When the server does not answer

A webview that cannot load its page shows a blank window and says nothing,
and the shell is not told either: wry 0.57 implements no
`didFailProvisionalNavigation` on WKWebView, so a failed first load fires no
page-load event at all, and on WebView2 it hooks `NavigationCompleted`
without reading `IsSuccess`, so a failure arrives as an ordinary `Finished`.
There is no failure signal to react to, so the shell asks before it loads.
`connection::open` is the one path that sends a window to a server's start
page (launch, `set_server`, `use_official_server`, sign-in cancel, the
picker's Cancel). It sends `GET <origin>/login` from Rust and loads the page
only once that answers.

- **What counts as an answer.** Any HTTP response, whatever its status,
  redirects included and not followed: a self-hosted deployment may answer
  `/login` with anything, a redirect could fail somewhere else and call this
  server down, and what the page then shows is the deployment's business.
  A request that connected and then timed out (15 s) also counts as up: the
  server is slow, and the webview can wait for it longer than the probe
  should. Only connection-level failures mean unreachable: no DNS answer;
  refused; TLS failed, which is what a captive portal intercepting `https://`
  produces; no connection within 8 s; or a connection closed before any
  answer. `connection::verdict` is the pure rule, tested over reqwest's
  `is_connect` / `is_dns` / `is_timeout`, and against real loopback sockets
  for an error status, an unfollowed redirect, a refused port and a server
  that never answers.
- **Only the frontend origin is probed.** The backend may be on another
  origin (above), and it is the frontend that the window loads; a backend
  that is down is the web app's to report.
- **The cached app first.** When the first probe of an attempt fails, the
  window still loads the start page once, since a Service Worker from an
  earlier visit may serve the cached UI (§10), which then handles the outage
  with its own offline screen. The shell decides from page-load events: a
  frontend commit (`PageLoadEvent::Started`) within 3 s, then, once it
  finishes (or after 10 s), `navigator.serviceWorker.controller` read with
  `eval_with_callback`. A controlled document means the cached app booted
  and the shell steps aside. No commit (macOS without a worker fires no
  page-load event at all) or an uncontrolled document (WebView2 commits and
  finishes its own error page under the frontend's URL) means it did not,
  and the offline page follows. Backoff probes and Try again do not repeat
  this. `connection::after_probe` and `after_cached_try` are the pure rules.
- **While it does not answer**, the window shows the bundled `offline.html`:
  the origin, the likely cause in plain words (`navigator.onLine` false
  overrides it), **Try again** and **Change server…**. The shell probes again
  after 2, 4, 8 and 16 s, then every 30 s (Rocket.Chat's desktop schedule),
  and opens the server as soon as it answers. Try again and the page's
  `online` event start a fresh attempt: an immediate probe and the backoff
  from the beginning. A first probe still running after 1.5 s brings the page
  up in its "Connecting…" state, so a slow server never leaves the window
  blank.
- **History stays clean.** At launch on the desktop the main window is
  created only once the first probe has answered, or failed, or passed
  1.5 s, so a reachable server is its first page, with no blank or bundled
  page under it for Back to reach. On iOS (`connection::launch`) the window
  is created at once on the bundled offline page, which doubles as the
  launch page (§11), and the server is sent only once that page has
  finished loading (at most 2 s). Leaving a loaded offline page for the
  server uses `location.replace`, so in both cases the bundled page is no
  entry for Back.
- **Stopping.** One attempt runs at a time. A new attempt supersedes the old
  one, and leaving the page, **Change server…** and closing the window stop
  it; a `tokio::sync::Notify` wakes the running probe or backoff sleep, so the
  task ends at once rather than at its next timer. The task sends the window
  anywhere only from the main thread, after checking there that its attempt
  is still current: the menu, the pages' commands and page loads all run on
  that thread, so a stop cannot fall between the check and the navigation
  and a stale attempt cannot replace the picker. A navigation the webview
  refuses is retried on the backoff, with its own cause on the offline page,
  rather than leaving the page at "Opening Wafflebase…".
- **Cost.** One extra request before every server load, so a launch waits a
  round trip (and a TLS handshake) longer before the first byte of the page.
  Offline without a cached app, the offline page appears about 3 s after the
  probe fails rather than at once, the price of giving a worker the chance.
- **After the page has loaded,** a dropped connection is the web app's to
  handle: its sync-status chip and Yorkie's reconnect ([sync-status.md](sync-status.md)).
  The shell neither probes nor takes the window away from a loaded
  frontend, and a failed navigation within it (View → Reload while offline)
  is not caught, for want of the same failure signal.

### 3. Sign-in

The login page renders links to `<backend>/auth/github` and, when configured,
`<backend>/auth/google`. Following them inside the webview is not acceptable:

- Google refuses OAuth in embedded user agents (`disallowed_useragent`).
- GitHub works, but the user types their GitHub password into a window with
  no address bar, and their browser's passkeys and password manager are not
  there.

So the shell intercepts those navigations and runs the login in the system
browser. The first release intercepts GitHub (and later Apple) only; Google follows
the same path in Phase 2. Until then the login page leaves "Continue with
Google" out inside any app shell (`isAppShell()`): followed there, it would
sign in the system browser and leave the app signed out. It reuses the CLI's flow and its defenses unchanged, under a new
`mode=desktop`:

```text
Webview navigates to <backend>/auth/github  (no `mode` param)
  │
  ├─ 1. lib.rs cancels it; if it came from the frontend's /login page,
  │     signin.rs starts sign-in against <backend>
  ├─ 2. GET <backend>/auth/providers → must report desktop support
  │     (absent → "too old"; false → desktop sign-in turned off)
  ├─ 3. Loopback listener on 127.0.0.1:<random>; nonce + PKCE verifier
  │     generated and held in memory only
  ├─ 4. System browser opens http://127.0.0.1:<port>/launch/<token>
  │     → <backend>/auth/github?mode=desktop&port&nonce&challenge
  ├─ 5. Confirmation page (CliLoginConfirmMiddleware) → Continue
  ├─ 6. Provider consent → callback → backend redirects to
  │     http://127.0.0.1:<port>/callback?code=…&state=<nonce>
  ├─ 7. login.rs checks nonce, Host and method exactly as the CLI does;
  │     the browser tab says "Return to Wafflebase"
  ├─ 8. Webview loads the bundled handoff page, which top-level POSTs a
  │     form { code, verifier, returnTo } to <backend>/auth/desktop/session
  │     (returnTo is the sign-in link's own, so the user lands where /login
  │     was sending them)
  ├─ 9. Backend consumes code + verifier (CliAuthStore), sets the same
  │     session cookies the OAuth callback sets, 303 → FRONTEND_URL plus
  │     the returnTo path if safeReturnPath accepts it
  └─ 10. The frontend's session check (GET /auth/me) succeeds as in a browser
```

**Why a cookie handoff instead of `POST /auth/cli/exchange`.** The exchange
returns bearer tokens to the caller. The frontend authenticates with httpOnly
cookies in the webview's own cookie store. Getting tokens from the native
process into that store means a different cookie API on each platform
(WKHTTPCookieStore, the WebView2 cookie manager) and a shell that holds
long-lived JWTs. With the handoff page, the response that sets the cookies is
one the webview itself receives, so the shell only ever holds a single-use
code and its verifier.

**Backend changes:**

| Change | Notes |
|--------|-------|
| `mode=desktop` on `GET /auth/github` | Same state, confirmation and nonce machinery as `mode=cli`. Entries in `CliAuthStore` record their mode, so a code minted for one flow cannot be redeemed through the other. The confirmation page names the desktop app instead of the command line |
| `mode=desktop` on `GET /auth/google` (Phase 2) | Google has no CLI mode today ([backend README](../../packages/backend/README.md) `/auth/google`: browser only). The Google guard gains the same state handling |
| `POST /auth/desktop/session` | Form-encoded `{ code, verifier, returnTo? }`, accepted only from a desktop `Origin` (below). Consumes like `cli/exchange`, then writes cookies with the existing `setAuthCookies` path and answers `303` to `FRONTEND_URL` (plus `returnTo` when `safeReturnPath` accepts it). A code that does not redeem answers `303` to `FRONTEND_URL/login?error=desktop_session`. Throttled like `cli/exchange` |
| `GET /auth/providers` | Adds `desktop: { github, google, windowsOrigin }` (`google` is `false` until Phase 2), so a new app can tell an old server apart and say so instead of hanging on the loopback timeout. `windowsOrigin` reports whether `http://tauri.localhost` is still an accepted handoff origin (below); only the Windows app reads it, and it refuses there before opening a browser rather than after the handoff POST is refused |

**The session endpoint only answers the desktop app.** Unlike
`cli/exchange`, which returns tokens to whoever calls it, this endpoint
signs in *the browser that sent the request*. Without a guard, any web page
could auto-submit a form carrying a code and verifier from the attacker's
own unfinished desktop login and sign the visitor's browser into the
attacker's account (login CSRF), after which documents the visitor creates
land in the attacker's workspace. A browser always sends `Origin` on a
cross-site POST and a page cannot forge it, so the endpoint refuses with
`403`, before touching the code, unless `Origin` is one of the webview
origins Tauri serves bundled pages from: `tauri://localhost` (macOS) or
`http://tauri.localhost` (Windows). `https://tauri.localhost`, which Tauri
uses only under `useHttpsScheme`, is not accepted because the app does not
set it. `null` is not accepted, since a sandboxed iframe on any site can
send it. These origins stop web pages, not other Tauri apps (see Risks).

Of the two, only `http://tauri.localhost` is a name a browser can reach, so
`WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=false` drops it from the allowlist on a
deployment with no Windows desktop users. That costs the Windows app its
in-webview sign-in and nothing else; the default keeps it accepted, since
most deployments would rather have Windows sign-in than close a hole that
needs a hostile local listener (see Risks).

The loopback listener's rules (127.0.0.1 only, single-use `/launch/<token>`,
nonce compared in constant time, `Host` check, `GET` only, five-minute
timeout) are those of [cli.md](cli.md) §3.1 and get no separate design here.
A server on plain `http://` that is not loopback cannot offer desktop sign-in,
for the same reason it cannot offer CLI sign-in. The shell enforces that on
the **backend** origin itself, not only on the frontend the picker validates:
the login link's origin is a separate address (`VITE_BACKEND_API_URL`), and
the sign-in puts the PKCE verifier and the one-time code on it. So
`navigation::is_secure_origin` requires `https://`, or `http://` on a
loopback literal, both in the navigation hook — where a plaintext remote
backend's sign-in link goes to the system browser like any other foreign
one — and again in `signin::start`, the one place that opens the listener.

Sign-out and token refresh need no change: they are the frontend's existing
`POST /auth/logout` and `POST /auth/refresh` calls, made from the webview with
its own cookies.

### 4. Navigation and windows

| Navigation | Action |
|------------|--------|
| Same window, frontend origin | Allow, except the docs site below |
| The documentation site (`/docs`, `/docs/…`) on the frontend origin, same or new window | Cancel, open in the system browser. wafflebase.io serves `packages/documentation` there; it is a website, and a window with no address bar or back button would trap a reader in it |
| `/auth/github` without `mode`, any origin, as a same-window navigation from the frontend's `/login` page | Cancel, run §3 against the link's origin (`/auth/google` joins in Phase 2) |
| The same link from any other page, or as a new window | System browser (a collaborator's hyperlink must not start sign-in against its host) |
| New window (`window.open`, `target=_blank`) to the frontend origin | Open a new app window (`window-<n>`) as a tab of the opener's window (§12) |
| Any other origin, same or new window | Cancel, open in the system browser |
| Download (`<a download>`) | Saved to Downloads (on iOS the app's `Documents`, shared with the Files app), without a dialog, only for `blob:` URLs the frontend minted or URLs on the frontend origin; anything else is refused. On macOS WebKit routes downloads to this handler before the navigation hook. The outcome goes back to the page as an event (below) |
| `<backend>/auth/desktop/session` from the handoff page | Allowed once, in the window running sign-in. If that window then renders anything but the frontend or a bundled page, sign-in fails and the window shows the error |

`tauri-plugin-opener` is registered without its link script
(`open_js_links_on_click(false)`). That script catches every `target=_blank`
click, cancels it and asks over IPC to open the URL, but the deployment's
pages get no IPC (§1), so with it on such a link did nothing at all. Off,
WebKit sends the request through `on_new_window` and the table above decides.

The frontend's `window.open` calls are external hyperlinks in sheets and
docs (`worksheet.ts`, `text-editor.ts`), for which the system browser is the
right place, and the document list's **Open in new window**
(`packages/frontend/src/app/documents/open-in-new-window-item.tsx`), a
same-origin `window.open(href, "_blank", "noopener")` that the table turns
into an app window, a tab of the opener's. **File > New Window** opens one the same way, at the
server's root, without going through the page. Every download goes through one of two helpers,
`downloadDocuments` (`app/documents/download-queue.ts`) and `downloadBlob`
(`app/docs/export-utils.ts`). Both fetch with credentials and then click an
`<a download>` on an object URL, so no download is a navigation to the backend
that would reach the system browser without cookies.

The page has no IPC, so the shell reports each download's outcome by running
`window.dispatchEvent(new CustomEvent('wafflebase:download-finished',
{ detail: { url, success } }))` in the window that started it
(`navigation::download_finished_script`), `url` being the request's (the
`blob:` URL the page clicked) and JSON-encoded. The filesystem path is never
sent to the remote origin. Every download the frontend asks for gets exactly
one event: an accepted one when WebKit finishes or fails it, a refused one
(not from the frontend, or no downloads folder) at once with `success:
false`, so the page never waits out its timeout
(`navigation::PendingDownloads`). The event goes to the page that clicked,
naming only the URL it clicked. The script runs
off the download hook (a spawned `eval`), not inside WebKit's delegate call.
The marker carries `downloadEvents: true` (§10); an older shell, without it,
sends no event, and the frontend treats a requested save as done.

### 5. Desktop features

- **Menus.** The standard app and Edit menus. On macOS this is functional, not
  cosmetic: without Edit menu items bound to Cmd+C/V/X/Z, those shortcuts never
  reach the webview. Editor shortcuts stay in the page (Google parity), so a
  menu item gets an accelerator only when no editor's shortcut catalog uses
  it: a menu accelerator wins over the page.

  | Menu | Items | Accelerator |
  |------|-------|-------------|
  | App | **Settings…**: the focused window to the frontend's `/settings`; on a bundled page it only raises the window, and with no server chosen it shows the picker (§12) | Cmd+, on a Mac only (Docs' subscript moves to Ctrl+Cmd+- there); none elsewhere, where Ctrl+, stays subscript |
  | File (top) | **New Tab**: the server's root as a tab of the focused window (§12) | Cmd+T, unused by every editor |
  | File (top) | **New Window**: a new app window at the server's root; with no server chosen it focuses the main window (the picker) | Cmd/Ctrl+N, unused by every editor |
  | File | **Copy Link**, **Open in Browser**: the focused window's URL, to the clipboard (`arboard`, from Rust) or the system browser | None: Cmd/Ctrl+Shift+C is word count in Google Docs, kept free for it |
  | View | **Back**, **Forward**, **Reload** | None: Cmd+[ / Cmd+] indent in Docs, Cmd+R fills right in Sheets |
  | Window | **Bring All to Front**, and macOS's own tab commands (§12) | None |
  | Help | **Wafflebase Help**: the docs site in the system browser | None |
  | View | **Zoom In**, **Zoom Out**, **Actual Size**: page zoom per window, stepping through fixed levels from 50% to 300% (`zoom.rs`), forgotten when the window closes | Zoom In Cmd/Ctrl+Alt+=, Zoom Out Cmd/Ctrl+Alt+-: every editor owns Cmd/Ctrl+= / - / 0 as document zoom ([document-zoom.md](document-zoom.md)). Actual Size none: Cmd/Ctrl+Alt+0 resets a block to paragraph in Docs |

  Window › Minimize carries no accelerator. `Menu::default` gives it Cmd+M,
  and Slides binds Mod+M to New slide (Google parity). A predefined item's
  accelerator cannot be removed, so `build_menu` swaps it in place for a
  plain Minimize item (`window-minimize`) that minimizes the focused window.
  Every other default item keeps its accelerator, including Hide (Cmd+H);
  Docs' find and replace is Cmd+Shift+H on a Mac instead
  ([keyboard-shortcuts.md](keyboard-shortcuts.md)).

  Copy Link and Open in Browser act only on a page of the frontend origin
  (`navigation::shareable_url`); on a bundled page, a `blob:` or `about:`
  document, or with no server chosen they do nothing, since such a URL means
  nothing outside the app. The clipboard needs no page permission or
  capability, so the deployment's origin still gets no IPC (§1).
- **Back and Forward without menus.** The window keeps the native title bar
  and has no toolbar, so the menu is the only built-in way back. Three
  more paths cover it, none of them a keyboard shortcut:
  - **Header buttons.** The frontend draws Back and Forward in `SiteHeader`,
    which every app page and editor shares, only when the shell's marker is
    present and its platform is not iOS, and not at phone width
    (`packages/frontend/src/lib/desktop-shell.ts`,
    `packages/frontend/src/components/desktop-navigation.tsx`). They are
    disabled when there is nowhere to go: from the Navigation API's
    `canGoBack` / `canGoForward` where it exists, otherwise from the router's
    `history.state.idx` and the furthest index seen, kept in
    `sessionStorage` so a reload still knows the later entries
    (`packages/frontend/src/lib/desktop-history.ts`). Clicking goes through
    the navigation guard's `traverse`, so an editor with unsent edits asks
    "Leave without saving?" first, as a link click does
    (`packages/frontend/src/components/navigation-guard/navigation-guard-provider.tsx`).
  - **Mouse buttons 4 and 5** go back and forward in the shell, through the
    same guard. The handler cancels the `mouseup`, so a webview that already
    navigates on them (WebView2) does not go twice or past the guard.
  - The trackpad swipe and **View > Back / Forward** still move the history
    directly and are not guarded, as a browser's own buttons are not.
  - **Trackpad swipe (macOS).** Each app window turns on WKWebView's
    `allowsBackForwardNavigationGestures` once built. A swipe to another page
    is an ordinary navigation and still passes through the navigation hook
    (§4); one between the frontend's own history entries is a same-document
    change, like `history.back()`.

  An overlay title bar with the buttons drawn in it was ruled out: it needs a
  drag region, and `data-tauri-drag-region` works through IPC, which the
  deployment's origin deliberately does not get (§1).
- **Window titles.** A window takes its page's `document.title` (the editors
  set it to the document's name), so windows side by side can be told apart in
  the Window menu, the Dock and Alt+Tab.
- **Plugins.** `window-state`, `single-instance` (a second launch focuses the
  existing window), `updater`, `dialog` (the update prompt), `opener` (system
  browser). `updater` and `dialog` are driven from Rust only; no capability
  grants their commands to any page.
- **Updates.** The app updates only the shell; the UI updates when the server
  does. Because the app ships with every server release (§7), most updates
  change nothing a user would notice, so `src-tauri/src/update.rs` keeps the
  background check silent: at launch and once a day (release builds) it
  downloads a new version, verifies its minisign signature against the public
  key compiled into `tauri.conf.json`, and installs it when the app quits; the
  next launch runs it. Only **Check for Updates…** in the app menu talks to
  the user: "up to date", or **Restart Now** / **Later** (Later leaves it for
  quit). The install at quit runs on `RunEvent::Exit` (macOS's Quit sends
  no `ExitRequested`). On macOS the quit waits for it with no time limit:
  where the file system cannot swap the two bundles in one step, the plugin
  moves the current app away and then the new one in, and exiting between
  the two would leave no app to launch. Waiting on the main thread is only
  safe because the quit first checks that this user can write the bundle and
  the folder holding it: an install that needs administrator rights instead
  hands its prompt to the main thread and blocks, which would hang the quit.
  Such an update is not installed at quit (the next launch checks again);
  **Restart Now**, with the main thread free, is the way to install it. On
  Windows the install runs on a worker the quit waits on for at most 30
  seconds. A check is bounded at ten minutes as a
  whole, since the plugin's per-request timeout does not reach the package
  download. On Windows the NSIS installer runs passively and, run at quit,
  does not relaunch the app the user just closed. A failed background check is
  logged, not shown.
- **Signing.** Apple Developer ID (G2 intermediate) with notarization on macOS.
  Windows builds are minisign-signed for the updater but not yet
  Authenticode-signed, so SmartScreen would warn on first run until a signing
  route is chosen (Azure Artifact Signing, or an OV certificate in a cloud
  HSM — EV no longer buys SmartScreen reputation). Until then the Windows
  build is not released at all (§7). Signing secrets live only in the
  `desktop-release` GitHub Environment, restricted to `v*` tags, which only
  an admin can create (§ Risks). The updater package and its `.sig` are
  turned on by `src-tauri/tauri.release.conf.json`, which only the release
  workflow passes, so a local `tauri build` needs no updater key.

### 6. WebKit checklist

Safari editing already works, but WKWebView is not Safari, and the desktop app
puts every macOS user on it. Before Phase 1 these are checked by hand in a
spike, against call sites in the current code:

| Area | Where | What to check |
|------|-------|---------------|
| Clipboard read | `navigator.clipboard.read` in sheets paste (`worksheet.ts`, `spreadsheet.ts`), 12 sites | Rich paste from Excel/Google Sheets works; permission prompts |
| Clipboard write | `ClipboardItem`, `writeText` | Copy to other apps keeps HTML + plain text |
| Fullscreen | `requestFullscreen`, slides presentation mode | Native fullscreen, or the existing overlay fallback ([slides-presentation-mode.md](slides/slides-presentation-mode.md)) |
| Downloads | §4 helpers | `blob:` downloads land with the right filename |
| IME | Docs, sheets, slides text | Korean composition, including the cases covered for Mobile Safari in [docs.md](docs/docs.md) |
| Storage | `localStorage`, IndexedDB | Persist across app restarts, per server origin |
| Fonts | Lazy-loaded Noto KR, slide fonts | Load and measure the same as Safari |
| Sync | Yorkie connection | Reconnects after sleep and network change |

Windows uses WebView2, which is Chromium, and needs only a smoke test.

To keep this from regressing, `test:webkit` (`packages/frontend`) joins CI.
It exists today but no workflow runs it.

### 7. Release

The app carries the repository's lockstep version and ships in the same
GitHub release as the server: publishing `vX.Y.Z` runs `docker-publish.yml`,
`npm-publish.yml` and `.github/workflows/desktop-release.yml` side by side.
The last builds a universal macOS bundle (signed, notarized, stapled; the disk
image notarized separately) and its updater package and attaches them to that
release. It is a separate workflow so that notarization, which waits on
Apple and can fail, never holds up or fails the server image. The secrets it
needs are in [`packages/desktop/README.md`](../../packages/desktop/README.md#releasing).

One version means one number in release notes, bug reports and the About
box, and no second release procedure. It is a release number, not a
compatibility contract: a 0.7.0 app opens a self-hosted 0.6.x server like any
other, and what a server supports is read from `/auth/providers` (§3).
`scripts/test/desktop-release.test.mjs` keeps `packages/desktop/package.json`,
`Cargo.toml` and `Cargo.lock` on the root version, so a release bump that
misses them fails before the tag; the workflow's first job checks the tag
again.

An earlier draft gave the app its own `desktop-v*` tags. That would have
needed its own release procedure, and since server releases own the
repository's "Latest", its update manifest a rolling release of its own. The
cost of riding the server's release is cadence: the app ships with every
server release, most of which do not touch the shell, which is why the
background update is silent.

Distribution is GitHub Releases only. The Mac App Store would require the
sandbox, under which the loopback sign-in listener and direct writes to
Downloads need entitlements and review for what is a thin shell; the
Microsoft Store adds a review cycle for no capability the installer lacks.
Homebrew and winget manifests can point at the same assets later.

**The iOS app stays off the Mac (decided 2026-12-10).** App Store Connect
offers an iPhone and iPad app on Apple silicon Macs by default. That default
was turned off for the iOS app (Pricing and Availability) because the iPad
layout in a Mac window was judged awkward, and it would compete with this
shell. The Mac stays on the Developer ID-signed, notarized `.dmg` above, and
the homepage offers the App Store for iPhone and iPad only. A native Mac App
Store build (a Tauri `mas` variant added to the iOS record as a Universal
Purchase) is a possible future task; it would reverse the GitHub-only
decision above, and Universal Purchase cannot be undone once two platforms
ship on the record.

**macOS only, for now (decided 2026-11-27).** The first public release ships
the Mac app alone. The Windows NSIS build works, but it is not
Authenticode-signed, so SmartScreen would greet every new Windows user with
"Windows protected your PC" and a **Run anyway** that a cautious user should
refuse; the maintainers chose not to ship or advertise a build whose first
impression is a security warning. So the release workflow has no Windows job,
the update manifest carries only the two `darwin-*` keys, and the homepage,
docs and package README link only the Mac download (a Windows or Linux visitor
is told those versions are coming). The Windows code is not dropped:
`verify-desktop (Windows)` in `ci.yml` keeps it compiling and tested on every
change to the package, and the backend keeps accepting the Windows webview's
origin (§3), so a returning Windows build needs no server release. Bringing it
back, once a signing route is decided, is one change: a `windows` job that
signs the installer, its `windows-x86_64` manifest entry and upload, and the
download links. `desktop-release.test.mjs` pins the macOS-only platform set,
so that change has to edit it.

**Where the manifest lives.** Every release carries the update manifest, latest.json, and
installers under stable names (`Wafflebase_universal.dmg`; a Windows
installer joins it when Windows ships), so the app polls
<https://github.com/wafflebase/wafflebase/releases/latest/download/latest.json> and download links use
`releases/latest/download/<name>`. The endpoint is compiled into every
installed app and cannot move without a manual reinstall; a unit test pins
it. The manifest's package URLs name the release's own tag, never `latest`,
so a download in flight cannot change under the app. A prerelease is never
"Latest", so it is never offered.

The manifest is uploaded last. Between publishing a release and the end of
the desktop run (about half an hour, mostly notarization) the new "Latest"
has no manifest or installers: update checks get a 404 and try again the
next day, and download links are briefly dead. If the run fails for good,
installed apps stay where they are until the next release.

**Keys that cannot be lost.**

| Key | Where | If lost |
|-----|-------|---------|
| Updater minisign private key | `TAURI_SIGNING_PRIVATE_KEY` secret + offline backup | Every installed app refuses every future update; users must reinstall by hand. Its public key is in `tauri.conf.json` |
| Developer ID Application certificate | `APPLE_CERTIFICATE` secret + offline backup | Reissue; nothing breaks. Apps signed with a timestamp keep running after it expires |

The certificate issued for the first release expires 2027-12-26. Newly
issued Developer ID certificates are valid for about 13 months, so renewal is
a yearly step in the README procedure.

### 8. Rollout

| Phase | Scope |
|-------|-------|
| 0. Spike | Unsigned shell that loads a deployment; run the §6 checklist on macOS. Go or no-go for Tauri |
| 1. Sign-in | Backend `mode=desktop` (GitHub), `/auth/desktop/session`, providers field. Shell: picker, navigation policy, login, downloads, menus. Unsigned macOS + Windows builds for the team |
| 2. Release | Google `mode=desktop`; signing, notarization, updater, released with the server (shipped: `desktop-release.yml`, `update.rs`); public release, macOS only (shipped); Authenticode, then the Windows release; `test:webkit` in CI |
| iOS spike | The shell built for iOS with desktop-only features gated off; `mode=mobile` sign-in over the `wafflebase` scheme (§11). No App Store submission |
| Later | Linux; file associations into import; deep links; offline reading and editing (§10 follow-ups); notifications, Print and multiple accounts (§12 follow-ups) |

### 9. What the Phase 0 spike found

Measured on macOS with Tauri 2.12.7 (wry 0.57.3), running the real app
against a local backend whose GitHub endpoints pointed at a fake OAuth server:

- **The handoff works on WebKit.** The cross-site form POST from
  `tauri://localhost` arrives with `Origin: tauri://localhost`. The cookies set
  on its `303` are kept, the frontend's next requests carry them, and they
  survive an app restart. The tracking-prevention risk below did not show up
  with the frontend and backend on the same site. It is still untested with
  the two on different sites.
- **The handoff page must not set `no-referrer`.** With
  `<meta name="referrer" content="no-referrer">`, WebKit sends `Origin: null`
  on the POST, as the Fetch spec requires, and the backend correctly refuses
  it. `handoff.html` carries a comment saying so.
- **`on_navigation` fires for the initial load, and for subframes too.** On
  macOS, wry passes only the URL, so the policy cannot tell a subframe from a
  top-level navigation. That is safe today because the frontend only embeds
  same-origin iframes. It has to be revisited if a cross-origin embed is ever
  added. On Windows the opposite holds: wry's WebView2 backend hooks
  `NavigationStarting`, which is top-level only, so subframe navigations are
  not checked at all. Neither gives a frame IPC, and `frame-ancestors 'none'`
  keeps bundled pages from being framed.
- **The remote origin really has no IPC.** A script on the deployment calling
  the shell's own commands and `plugin:opener|open_url` was refused by the ACL
  for each one. `withGlobalTauri` still exposes an inert `window.__TAURI__`
  object to remote pages.

### 10. Offline boot

Launched with no network, the app used to show an empty window: it loads the
deployment's frontend from its URL (§1), and there was nothing to load. Slack's
desktop app answers this with a Service Worker that caches its UI, and so does
this app. The worker belongs to the **frontend**, not the shell, so it keeps
§1's property: the shell carries no frontend code, and the UI a user sees
offline is the one their server last served. For now the frontend registers it
only inside the desktop app, which it recognizes by a marker the shell injects
into every page (`window.__WAFFLEBASE_DESKTOP__`, carrying the app version and
platform). Besides the worker, the frontend reads it only for presentation:
the header's Back/Forward buttons (§5), the document list's "Open in new
window" label, the iOS affordances (§11), and whether to wait for a
download's outcome event (`downloadEvents`, §4). It gates no data or
permission, and a browser page that fakes it gains nothing. The frontend design is in [frontend.md](frontend.md) § Offline app
shell.

**Spike: Service Workers work in the shell's WKWebView.** Measured on macOS 26
(Darwin 25.3) with Tauri 2.12.7 / wry 0.57.3, running the debug shell against
`http://localhost` (a secure context, like any `https://` deployment):

- wry gives each window `WKWebsiteDataStore.defaultDataStore` (persistent; the
  app sets no `incognito` and no data-store identifier), and sets
  `limitsNavigationsToAppBoundDomains` on iOS only. App-Bound Domains, which
  gate Service Workers in a third-party WKWebView on iOS, do not apply on
  macOS.
- A test page reported `'serviceWorker' in navigator`, registered /sw.js,
  reached `ready` and got `controllerchange` within 120 ms of first load.
- After quitting the app and **stopping the server**, a relaunch loaded the
  page with `navigator.serviceWorker.controller` set, `workerStart > 0` in its
  navigation timing, and the precached Cache Storage entry present: the worker
  served it, and both the registration and the cache survived the restart.
- The real frontend build did the same: offline, `/login` rendered the offline
  screen with the page controlled by `sw.js`. The Chromium equivalent (the
  WebView2 engine) did too for `/login` and for a signed-in deep link never
  visited before, which is what precaching `PrivateRoute` is for.
- With no worker registered and the server down, the shell logs the
  navigation (`navigation … -> Allow`) and **no** page-load event follows.
  With the worker, `PageLoadEvent::Finished` fires for the frontend URL as for
  any load. Windows was not run; WebView2 is Chromium and supports Service
  Workers for `https://` origins, but see below on its page-load event.

**What works offline, and what does not.**

| | Offline |
|-|---------|
| Launch, window, menus, **Change server…** | Yes, as before |
| The app's UI at `/login` or any signed-in route | Yes, from the worker's cache, showing the offline screen ("You're offline", documents are on the server, Try again; retries on the browser's `online` event) |
| A route opened once online (an editor's chunk) | Its code is cached, but it sits behind the session check, so it shows the same screen |
| Document list, documents, sign-in | No: they need the API and Yorkie, which are not cached and must not be |
| A server never opened online, or a first launch | No worker yet: what the unreachable-server page (below) is for |

The offline screen makes no claim that anything is saved or available locally.
The same rule as [sync-status.md](sync-status.md), for the same reason.

**With the unreachable-server page.** The shell's bundled failure page (probe
before load, backoff, Retry / Change server) and this cached UI answer the same
condition, and the cached UI should win when it exists, since it is the user's
own app and recovers in place. The shell cannot ask the remote origin anything
over IPC, and should not learn to, but it does not need to:

1. Probe as planned. When the server answers, load it; nothing changes.
2. When the probe fails, **navigate to the server's start URL anyway** rather
   than straight to the bundled page.
3. On `PageLoadEvent::Finished` for the frontend origin, ask the page whether
   a worker served it:
   `window.eval_with_callback("!!(navigator.serviceWorker && navigator.serviceWorker.controller)", …)`.
   `true`: the cached UI booted; stop, and leave recovery to the page's own
   Try again and `online` handling. `false`: show the bundled page.
4. No frontend commit (`PageLoadEvent::Started`) within 3 s (macOS with no
   worker fires no page-load event at all, measured above): show the bundled
   page. Once a commit arrives the shell waits for `Finished` up to 10 s, so a
   cached app booting slowly on a busy machine is not navigated away mid-boot
   (§2 "When the server does not answer" has the implemented rule).

Step 3's check is needed on Windows, where wry fires `Finished` on WebView2's
`NavigationCompleted` whether or not the navigation succeeded, so an error page
would otherwise look like a booted app. Only the shell evaluates script, and
the page cannot start anything. A page that lies only stops the shell from
replacing it. `eval_with_callback` was run against the offline frontend in the
spike and returned the expected value. The unreachable-server work implements
it in `connection.rs` (`after_probe`, `after_cached_try`).

**Follow-ups: reading and editing offline.** Each is a separate design, in
this order:

1. **Read a recently opened document.** The worker must keep storing no API
   response or document content, because its cache is shared by everyone who
   uses this browser profile and is not cleared on sign-out. A read-only copy
   would therefore come from the editor: a Yorkie snapshot (`Document.toBytes()`)
   written to IndexedDB when a document is opened, keyed by user and document,
   cleared on sign-out, with a small recent-documents index the offline screen
   lists. It renders through the existing read-only `Mem*Store` path that
   revision previews already use ([revision-history.md](revision-history.md)).
   It needs a cached signed-in identity, since `/auth/me` is unreachable, and
   an answer to whether a copy of a document the user has since lost access to
   may still be shown.
2. **Edit offline.** This is Yorkie's `ClientOptions.store` and the
   stable-`clientKey` trade described in [sync-status.md](sync-status.md)
   § Non-Goals: a stable key brings the SDK's single-active-session guard,
   which refuses a second window on the same document. The desktop app makes
   that trade more pressing, not different: it opens documents in several
   windows of one webview profile.

### 11. Mobile (iOS)

Tauri 2 builds the same crate for iOS, so the iPhone and iPad app is this
shell, not a second one. It builds and runs on the iOS simulator
(`ios:build:sim`; the launch sequence below was verified on recordings
there), but an end-to-end sign-in on a simulator or device is still
pending, so the Safari hand-off and the scheme callback's arrival are
unverified. *(Update 2026-12-10: the app is live on the App Store as one
universal iPhone and iPad app, app id `6842273939`,
<https://apps.apple.com/app/id6842273939>; version 0.6.22 is live.)*

**What is shared.** Everything that does not depend on a desktop window
manager: the server profile and picker (§2), the reachability probe and
offline page, the navigation policy (§4), the bundled pages and their
capability, and the handoff page and `POST /auth/desktop/session` (§3). The
remote origin still gets no IPC. On iOS, as on macOS, Tauri serves bundled
pages from `tauri://localhost` through a `WKURLSchemeHandler`, so the
handoff POST carries an `Origin` the backend already accepts and the
allowlist does not grow.

**What is gated off.** These are compiled only under `cfg(desktop)`:

| Desktop feature | Why not on iOS |
|-----------------|----------------|
| `updater` (§5) | The App Store forbids an app replacing its own code (Guideline 2.5.2); the shell updates through the store. The UI still updates with the server, since it is loaded from it |
| `single-instance` | iOS runs one instance of an app by definition |
| `window-state` | There is one full-screen window; nothing to remember |
| App, Edit and View menus | iOS has no menu bar. The system's edit menu and keyboard shortcuts reach the webview without one |
| New windows (`window.open` to the frontend origin) | One window. wry has no new-window hook on iOS (`on_new_window` is macOS-only), so an initialization script turns `window.open` and `target=_blank` links into a navigation of the current window, which `on_navigation` decides as usual: the frontend loads in place, other origins go to the system browser |
| Loopback sign-in listener | Replaced by the scheme callback below |

**Why the loopback flow cannot work.** Opening Safari sends the app to the
background, and iOS suspends a backgrounded app within seconds, listener
included, so the callback to `127.0.0.1` has nobody to answer it. RFC 8252
§7.1 names the alternative for native apps: a private-use URI scheme.

**Sign-in on iOS.** The app registers the scheme `wafflebase` (the deep-link
plugin writes it into the app's URL types). The flow is §3's with the
listener taken out:

```text
Webview navigates to <backend>/auth/github  (no `mode` param), from /login
  │
  ├─ 1. Cancelled; GET <backend>/auth/providers must report mobile.github
  ├─ 2. Nonce + PKCE verifier generated and held in memory only
  ├─ 3. System browser (opener plugin) opens
  │     <backend>/auth/github?mode=mobile&nonce=<hex>&challenge=<s256>
  │     (no port, no /launch token: there is no listener to front it)
  ├─ 4. Confirmation page → Continue → provider consent → callback
  ├─ 5. Backend redirects to
  │     wafflebase://auth/callback?code=…&state=<nonce>
  │     (or ?error=<reason>&state=<nonce>); Safari asks to open the app
  ├─ 6. The app is resumed with the URL; it accepts it only while a sign-in
  │     is pending and only if state equals the pending nonce (constant
  │     time), then discards the nonce, so a second delivery is refused
  └─ 7. Handoff page POSTs { code, verifier, returnTo } to
        <backend>/auth/desktop/session, as §3 steps 8–10
```

Backend side, `mode=mobile` is a third `CliAuthMode` beside `cli` and
`desktop`, with the desktop gates: a PKCE challenge is required, and the
mode is offered only where desktop sign-in is and the deployment has opted
in (`WAFFLEBASE_MOBILE_SIGNIN=true`, below; `/auth/providers` reports
`mobile: { github }` as `desktop.github` and that switch together). The
callback's query parameters are exactly the loopback callback's (`code` or
`error`, plus `state`); only the base changes from
`http://127.0.0.1:<port>/callback` to `wafflebase://auth/callback`. A code
minted for `mobile` redeems only at `POST /auth/desktop/session`, never at
`cli/exchange`, and that endpoint keeps its `Origin` check.

If iOS terminates the suspended app rather than resuming it (memory
pressure during a long consent), the nonce and verifier are gone, the
callback finds no pending sign-in and is dropped, and the user signs in
again. Persisting the verifier to survive that is not worth what it would
expose.

**Threat model.** Any app can register `wafflebase` too, and iOS does not
say which one receives the URL when two do (RFC 8252 §8.1). What a hijacker
gets is a single-use code and the nonce. The code is bound to a PKCE
challenge whose verifier never leaves the shell, so it cannot be redeemed at
`/auth/desktop/session` or anywhere else, and it expires in a minute.
The reverse direction, a page or app that opens
`wafflebase://auth/callback?code=<attacker's code>` to sign the victim's app
into the attacker's account, fails the state check: the app accepts a
callback only for the nonce of a sign-in it started, and an attacker who
does not intercept that sign-in's redirect never learns it. What remains is
denial of service: a hijacking app can swallow the callback, and the sign-in
times out. That is accepted.

That covers a hijacked sign-in the real app started. It does not cover
client impersonation (RFC 8252 §8.6): a malicious app that holds the scheme
starts its own `mode=mobile` login, with a nonce and verifier of its own,
and gets the victim to tap Continue (a link in a message, a page that
navigates Safari to the start). The code then comes back on the shared
scheme to the app that holds the matching verifier, and it redeems it at
`/auth/desktop/session` from native code. The `Origin` check there does not
stop it: an allowlist of origins constrains browsers, and a native HTTP
client sets `Origin: tauri://localhost` itself. The result is a full session
for the victim's account, not a denial of service.

The gate against that is the confirmation page (§3), which is shown before
anything is minted and says the sign-in completes in an app on this device.
`CliLoginConfirmMiddleware` also refuses to show it to a mobile start that
arrives from any other origin (`Sec-Fetch-Site: cross-site` or
`same-site`), so neither a page on another site nor one on a sibling
subdomain can navigate the victim one tap away from a session; the start is
handed to the guard unconfirmed, which answers its 400. The only verdicts a
mobile request legitimately carries are `none` (the app opening the system
browser) and `same-origin` (the page's own Continue click), and the page
itself is shown only to `none`: a same-origin request without the Continue
click's confirm token is a link on this deployment (a hyperlink in a shared
document) and is refused like the others. The guard refuses any unconfirmed
mobile request rather than falling back to a browser login. A mobile start
with no `Sec-Fetch-Site` at all is refused the same way. Safari sends the header
from iOS 16.4, so an older one could not say whether another site sent it;
the app therefore requires iOS 16.4 (`tauri.ios.conf.json`, pinned by a
test), where the system browser always sends it, and a start without it is
not the app's. A start the app opens
through the opener reports `none` and is unaffected. That check cannot tell
a link tapped in another app (which Safari also reports as `none`) from the
real app's start, so the page's wording is the last control there.
`ASWebAuthenticationSession` does not close this variant: it protects the
initiator's callback, and here the attacker is the initiator.

**Off unless a deployment opts in.** Because that residual risk cannot be
closed from the server, mobile sign-in is not on by default: a deployment
accepts it only with `WAFFLEBASE_MOBILE_SIGNIN=true` (the literal, trimmed,
case-insensitive; anything else is off). Not every deployment's users run
the iOS app (live on the App Store since 0.6.22), so on by default would
make every deployment carry the impersonation path for users who may never
install it; an operator turns it on once their users run the app. Off, `/auth/providers` reports `mobile.github: false`, the
confirmation page is not shown, the guard answers a `mode=mobile` start
with a 400 that names the variable, and `POST /auth/desktop/session` stops
accepting `mobile` codes, so turning it off also strands any code minted
just before.

**Why not universal links.** An `https://` callback that iOS verifies as
belonging to the app would rule out the hijack, but it needs an
`apple-app-site-association` file for the app's team and bundle ID on the
callback's domain. A self-hosted deployment is on its own domain, and every
one of them would have to host that file for an app it does not build. The
scheme works on any server, and PKCE already keeps an intercepted code from
being redeemed. It does not stop the interceptor from swallowing the
callback, so the sign-in can still be made to fail (see above).

**Follow-up: `ASWebAuthenticationSession`.** This release opens Safari
through the opener plugin. Apple's authentication session would keep the
user in the app, share Safari's cookies and passkeys, and deliver the
callback to the session that asked for it, so a second app registering the
scheme would never see it. It needs a small Swift plugin, since Tauri does
not expose it; the backend side does not change.

**Launch.** A cold start shows one still logo from the launch screen to
the first screen. `LaunchScreen.storyboard` draws the lockup: the Facet mark
(72pt) with the "Wafflebase" wordmark 16pt below it, the group centred on
the safe area, on `LaunchBackground` (`#FFFFFF`, dark `#09090B`, the
frontend's background). The logo is drawn there only; the pages over it
while the app starts are transparent and draw none, so no web frame can
misplace it. Assets and their generation: [ios-app-store.md](ios-app-store.md) §2.

1. `connection::launch` builds the main window in `setup`, inside
   `didFinishLaunching`, on the bundled offline page. A window built only
   after the probe answered left the screen black for a frame once the
   launch screen went, then blank while the server's page loaded.
2. The probe runs as §2 describes. The server is sent once the bundled page
   has loaded (`LAUNCH_PAGE_WAIT`, 2 s at most), by `location.replace`.
3. The frontend's first screen crossfades in over the lockup.

`configure_ios_webview` (`lib.rs`) sets up the webview for this, as soon as
it is built, around three WebKit facts measured on an iPhone 16 Pro
simulator:

- **The first viewport excludes the safe area.** With UIKit's default
  `contentInsetAdjustmentBehavior` (`automatic`, which wry leaves),
  `innerHeight` was 778pt of an 874pt screen for about 470ms while
  `env(safe-area-inset-*)` already reported the insets, so anything placed
  from them jumped 48pt. The shell sets it to `never`, as Capacitor does;
  the pages declare `viewport-fit=cover` and place themselves from `env()`.
- **A cross-origin navigation blanks the webview.** `tauri://` to
  `http(s)://` swaps the web process, and WebKit shows only the webview's
  own background until the new page paints, about 0.7 s, which no ordering
  on the shell's side avoids. So the webview and its scroll view are clear,
  and the storyboard's view is inserted behind the webview, pinned to tao's
  root view: whenever WebKit draws nothing, the exact launch screen shows.
  The storyboard stays the one source of the design.
- **A fresh web process reads the insets as 0.** For about 100–150ms after
  that swap, WebKit can lay the page out with every
  `env(safe-area-inset-*)` at 0, and nothing (no resize) announces the
  change.

The window is built with no input accessory view (`build_window`): the
Previous / Next / Done bar over the keyboard is a web form's, and the editors
have their own Done. The page's scale is locked from the web side, not here
([mobile-experience.md](mobile-experience.md)), so installed versions get it.

The pages over the lockup:

- **Launch page.** `launch.js` marks the bundled offline page as iOS
  (`data-platform`), and as the launch page when it is the window's first
  page. It is transparent, hides its own mark, and keeps its status hidden
  until 1.5 s (the desktop's `SHOW_CHECKING_AFTER`) or an unreachable
  verdict; "Connecting…" and "Can't reach" then appear below the lockup,
  which does not move.
- **Frontend.** In the iOS shell only, an inline script in `index.html`
  removes the boot splash and sets `.launch-ios`: `html` and `body`
  transparent, `#root` invisible and hidden from assistive tech, with a
  visually hidden "Loading Wafflebase" status. `src/lib/launch-overlay.ts`
  ends it once the first screen that is not a `Loader` is rendered (every
  mounted `Loader` holds it; `LaunchOverlayRelease` reports the rendered
  location, so a `<Navigate>` is no gap), on a crash screen, or after 10 s.
  It then waits until the insets read non-zero on two consecutive frames
  (at most 2 s) and crossfades `#root` and a backdrop in the page's
  background in over 250ms (100ms under reduced motion). Browsers and the
  desktop app keep the boot splash and `Loader`s unchanged.

**App Store readiness.** The items an App Store submission needs are
answered in [ios-app-store.md](ios-app-store.md): the iOS bundle ID
`io.wafflebase.app` and opaque icon, the privacy manifest, a way back to the
server picker without a menu bar, Sign in with Apple (Guideline 4.8, a new
`apple` provider that also works under `mode=mobile`), account deletion from
settings (5.1.1(v)), and APNs push for every bell notification as the
Guideline 4.2 answer. One item stays open:

- **Service Workers and App-Bound Domains.** wry turns on
  `limitsNavigationsToAppBoundDomains` on iOS (§10), and a third-party
  WKWebView on iOS runs Service Workers only for app-bound domains, which
  are a fixed list of at most ten in the app's Info.plist. A user-chosen
  server cannot be on it, so §10's offline boot is not expected to work on
  iOS, and that limit also needs checking against navigation to an
  arbitrary server.

Distribution is then TestFlight and the App Store, not GitHub Releases (§7).

**Share extension.** Sharing from other apps to a workspace is a separate
extension target with its own credential, a share token the shell has the
signed-in page mint after a page load, as it hands over the APNs token
(`share_token.rs`): see [ios-share-extension.md](ios-share-extension.md).

### 12. Behaving like a Mac app

The shell started as a window around a website. These choices make it
behave as Mac users expect of a document app, without giving the
deployment's origin any IPC (§1).

**Window model: native tabs.** Every app window is built in `build_window`
with the same `tabbing_identifier`, so macOS groups them as NSWindow tabs.
**File › New Tab** (Cmd+T) opens the server's root as a tab of the focused
window, and a same-origin `window.open` or `target=_blank` from a page opens
as a tab of the window that asked (§4), so **Open in new window** in the
document list lands there too. **File › New Window** (Cmd+N) still opens a
separate window. macOS supplies the tab bar and the Window menu's tab
commands (Show Tab Bar, Show All Tabs, Merge All Windows, Move Tab to New
Window) for any window with a tabbing identifier, so the shell draws none of
it. Each tab is an ordinary window with its own webview, title and zoom, so
the navigation policy, downloads and menus need no tab-specific path. The
shell records the open windows, their URLs and tab groups, whenever they
change (a page loads or retitles itself, as client-side routing does; a
window opens or closes) and at exit, and reopens them the first time after
launch that the main window shows a page a session may hold (at most 20
tabs, same server only). A launch that lands on `/login` waits until
sign-in reaches such a page, so the tabs do not reopen onto the sign-in
page; if the main window was closed meanwhile with another window left, the
first window to reach such a page takes the main window's place. Only routes that carry no capability are saved,
without query string, fragment or userinfo, so share, invite and template
links and URL credentials never reach session.json. A save that would
leave no window (closing the last one, which quits on Windows and Linux, or
closing them all on macOS) never overwrites the file, so the last windows
still come back on relaunch. `window-state` keeps tracking only the stable
`main` label: numbered `window-N` labels restart every launch, so a saved
frame would land on the wrong window, and restored extra windows open at
the default position instead.

Two alternatives were rejected (Alternatives Considered). Several webviews
in one window (Tauri's `unstable` multiwebview) is behind an unstable
feature flag, and would make the shell lay out, focus and route menus per
webview, work macOS already does per window. Tabs inside the SPA would keep
several canvas editors, each with its own Yorkie document and connection,
mounted in one page, multiplying memory and sync traffic in the tab the user
is not looking at, and would need per-tab state (history, zoom, title)
reimplemented in the frontend for the desktop alone.

**Lifecycle.** Closing the last window no longer quits the app on macOS: the
shell answers `RunEvent::ExitRequested` with `prevent_exit` when no window
is left, and `RunEvent::Reopen` (a Dock click with no visible window) opens
one at the server's root, or the picker with no server chosen. Cmd+Q still
quits, and the updater's install on `RunEvent::Exit` (§5) runs as before.
**Window › Bring All to Front** and a **Help** menu whose **Wafflebase Help**
opens the docs site in the system browser complete the standard menus.

**Unsaved-work guard.** Closing a window or quitting while edits have not
reached the server asks first, as the in-page navigation guard does (§5).
The shell cannot ask the page over IPC, so the contract is a global the
frontend defines from its sync status: `window.__wafflebaseHasUnsavedWork`,
a function returning `true` while any open document has local changes not
yet acknowledged. On a close request the shell holds the close, reads
`window.__wafflebaseHasUnsavedWork?.()` with `eval_with_callback`, and closes
at once on `false`, or asks **Close anyway?** on `true`; Quit asks once for
all windows. Switching server in the picker (which closes every other
window) and Change server… (which replaces the main window's page) ask the
same way, against the server still in use, before changing anything. A page
without the function (a bundled page, or an older server) reports nothing
unsaved, so an old server closes as before.

**Settings and Cmd+,.** **Settings…** (Cmd+,) in the app menu sends the
focused window to the frontend's `/settings` by a client-side route change.
That change bypasses the page's own navigation guard and unmounts the
document, so when the page has changes that have not synced the shell asks
first, as Close does, and leaves the editor as it is on Cancel; on the
settings page already it does nothing. On a bundled page (connecting,
sign-in, handoff, offline, the picker) it only raises the window: opening the
picker there would cancel a sign-in or connection in flight. With no server
chosen it shows the picker, the shell's only setting. The accelerator is
macOS-only; on Windows and Linux Settings… has none and Ctrl+, stays Docs'
subscript. Docs binds Mod+, to subscript (Google
parity), and a menu accelerator wins over the page (§5), so in the shell
Cmd+, can no longer reach it. Settings on Cmd+, is the Mac convention users
reach for first, so it keeps the chord, and Docs adds Ctrl+Cmd+- (Pages'
subscript) as the Mac alternative; the web keeps Mod+,
([keyboard-shortcuts.md](keyboard-shortcuts.md)).

**Webview defaults.** `disable_drag_drop_handler()` lets Finder drops reach
the page as HTML5 drop events, which Tauri otherwise consumes for its own
drag-drop event, so chat attachments and file drops into Sheets and Docs work
as in a browser. Background throttling is disabled, so a hidden, minimized or
covered window keeps its Yorkie connection and timers running and is current
when shown; WebKit honours this from macOS 14.

**Follow-ups, out of scope here.** Each needs a decision first:

- **Notifications and Dock badge** for chat and comments. The page has no
  IPC, so it needs either a narrow capability for the deployment's origin
  (reversing §1 for one command) or a shell-side channel the page signals
  without IPC, like the download event (§4).
- **macOS deep links** (`wafflebase://`, universal links) opening a document
  in the app, which needs routing a link to the right server (Non-Goals).
- **Print** (Cmd+P), which needs the shell to drive the webview's print
  operation and a decision on which editors' print paths it should reach.
- **Several accounts or servers at once**, which needs a separate webview
  data store per account.

### Risks and Mitigation

| Risk | Mitigation |
|------|------------|
| WKWebView differs from Safari (clipboard, downloads, fullscreen) | §6 spike before Phase 1. The shell is small, so falling back to Electron costs little until Phase 1 lands |
| WebKit regressions reach desktop users unnoticed | `test:webkit` in CI (Phase 2) |
| The server is unreachable and the webview reports no failure (§2) | Probe before every load, bundled offline page with backoff retry. A probe can still disagree with the webview (a proxy or certificate setting only one of them honours); a false "unreachable" keeps retrying and Change server… is always on the page, a false "reachable" is the old blank window |
| App and self-hosted server versions drift | No frontend in the app; `desktop` field in `/auth/providers` turns an old server into a clear message, not a timeout |
| WebView tracking prevention drops the cookies set by the cross-site handoff POST | Verified in the spike. Fallback: write the cookies through each platform's native cookie store |
| A loopback listener is reachable by local pages and processes | Same nonce, `Host` and single-use rules as the CLI, reviewed there |
| Remote content reaching native APIs | No capability for remote origins; all native behavior is driven from navigation events |
| Signing certificates and their cost | Secrets scoped to the `desktop-release` Environment, restricted to `v*` tags; Phase 1 builds are unsigned and internal |
| The agent App can publish a release (`contents: write`), and a release runs the workflow file at the tagged commit, so a tag on a commit that edits the file could drop its guard | The first job refuses a release the App authored and every job reading a secret depends on it (`release-guard.test.mjs`), as in the server's publish workflows. That guard is in the file, so the backstop is outside it: the Environment's secrets reach only a job on a `v*` tag, and the ruleset **Release tags: admins only** lets only the admin role create, move or delete one, so they reach only a commit a maintainer tagged, whatever the file says. The Environment had a required reviewer until the first release; it was dropped (2026-11-27) so the app ships unattended like Docker and npm, which made the ruleset the one backstop: weakening it, or giving the App a bypass, needs the reviewer back first |
| The manifest names an asset the release does not carry | Every installed app logs a 404 and nobody sees it. `desktop-release.test.mjs` checks that the names agree across the Collect steps, the manifest, the upload and the README's download links |
| A cached UI keeps users on an old build after a deploy | Navigations are network-first: the cache answers only when the server cannot. A deploy changes `sw.js`, and the new worker replaces the old shell and prunes old chunks ([frontend.md](frontend.md) § Offline app shell). `VITE_SERVICE_WORKER=off` turns it off and unregisters it |
| Every server release ships the app, most without shell changes | Silent background update, installed on quit (§5); one ~10 MB download per release |
| The updater key leaks | An attacker who can also serve the manifest could ship a signed update. The manifest is on GitHub Releases, writable only by the repository; rotating the key requires a release that trusts both keys before the old one is dropped |
| Deployments on plain `http://` cannot sign in | Same constraint as CLI sign-in; the picker says so when validating the frontend URL, and `navigation::is_secure_origin` applies the same rule to the backend origin the login link names, so no exchange runs over cleartext |
| The window's URL is read after a `/auth/github` navigation is cancelled (client-side routing to `/login` fires no event), so a foreign sign-in link clicked just as the window itself moves to `/login` is taken over against the foreign origin | Accepted. The race needs the click and an app-driven route change within one main-thread turn. The foreign backend then holds that attempt's nonce, so it can cancel a real sign-in in progress or finish the attempt against itself, but its OAuth page opens in the system browser with an address bar, and its session POST sets no cookie on the chosen server. Requiring the link to be on the frontend origin is not an option: the backend may have its own (`VITE_BACKEND_API_URL`). Pinning the backend origin after the first sign-in is the follow-up if this needs closing |
| Every Tauri app on the machine serves its bundled pages from the same origins (`tauri://localhost`, `http://tauri.localhost`), so another installed Tauri app, or one that renders untrusted HTML in its bundled origin, can POST an attacker's code with an allowed `Origin` (login CSRF) | Accepted. It needs a hostile or vulnerable app already on the machine. Tauri offers no per-app origin to check instead; binding the code to the app would need a secret the app holds and a page cannot read, which is a larger change than this risk warrants today |
| `http://tauri.localhost` is reachable from an ordinary browser in more than one way: Chrome and Firefox resolve RFC 6761 `*.localhost` to loopback, so a process already listening on the user's port 80 could serve a page with an allowed `Origin`; and `tauri.localhost` is also a real DNS name, so a browser that does not special-case `.localhost`, or a resolver that answers for it, can be pointed at a remote page that produces the origin | Accepted by default, because dropping it costs Windows users their sign-in. `WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=false` is the per-deployment opt-out; macOS and Linux keep theirs on `tauri://localhost`, which no browser can produce at all. The residual risk is a login CSRF, bounded by the code's one-minute single-use lifetime |
| Another iOS app registers the `wafflebase` scheme and receives the callback of a sign-in the real app started (§11) | The code is useless without the PKCE verifier, which never leaves the shell; a forged callback fails the nonce check. Residual: the hijacker can swallow the callback, so that sign-in fails. `ASWebAuthenticationSession` is the follow-up that closes it |
| An app that holds the `wafflebase` scheme starts its own `mode=mobile` login with its own nonce and verifier, gets the victim to tap Continue, and redeems the code at `/auth/desktop/session` from native code with a forged `Origin` (client impersonation, RFC 8252 §8.6; §11) | The `Origin` check does not constrain a native client, so the confirmation page is the gate: it names the app and asks the user to continue only if they just tapped Sign in in it. A mobile start arriving from another origin (`Sec-Fetch-Site: cross-site` or `same-site`), or with no `Sec-Fetch-Site` (the app requires iOS 16.4, whose browser always sends it), is not shown the page and gets the guard's 400. The whole path is off unless the deployment sets `WAFFLEBASE_MOBILE_SIGNIN=true`, since no iOS app ships yet. Residual, once on: a start opened from another app's link reports `none` and still reaches the page. `ASWebAuthenticationSession` does not close this, since the attacker is the initiator |
| The iOS app is rejected at App Store review (4.2 minimum functionality, 4.8 Sign in with Apple, 5.1.1(v) account deletion, privacy manifest) | Not submitted until each is answered (§11). The spike costs little if the answer is no: the iOS code is the desktop crate with features gated off |
| A `mode=cli` or `mode=desktop` start that another site navigated the browser into is answered with the confirmation page, not refused. `CliLoginConfirmMiddleware` runs before the guard's `Sec-Fetch-Site` check, which therefore only ever sees the same-origin Continue click. This is inherited from the CLI flow | The confirmation click remains the gate, and the code goes to a loopback port on the victim's own machine. Enforcing the check in the middleware for these modes is a follow-up: first confirm what `Sec-Fetch-Site` browsers report after the loopback `/launch` redirect, so the fix does not refuse genuine sign-ins. `mode=mobile` is already checked there (row above), and more narrowly — `same-site` is refused too — since the app opens the start directly in Safari, which reports `none` |

## Alternatives Considered

| Alternative | Why not |
|-------------|---------|
| Electron | Same Chromium everywhere, the closest match to the Chromium-only visual tests. Rejected because the web app already works in Safari, so its main advantage buys little, while it costs ~100 MB per install, more memory and security defaults that must be set by hand. It stays the fallback if the §6 spike fails |
| Installable PWA | No control over sign-in, downloads, menus or updates, and it depends on the user's browser (Safari and Firefox install support differs). Adding a web manifest is cheap and worth doing on its own, but it is not this app |
| Several webviews in one window for tabs (Tauri multiwebview) | Behind Tauri's `unstable` feature, and the shell would lay out, focus and route menus per webview, which native NSWindow tabs get from macOS (§12) |
| Tabs inside the SPA | Keeps several canvas editors and their Yorkie documents mounted in one page, and needs per-tab history, zoom and title rebuilt for the desktop alone (§12) |
| Bundle the frontend into the app | Every server upgrade would need an app release, and a team on an older server would get a frontend newer than its API |
| A shell-level copy of the last frontend, served offline through a custom protocol | Considered for §10 in case Service Workers did not work in WKWebView; they do. It would need the shell to fetch and store a remote bundle, and serving it from a bundled origin puts the deployment's code where `capabilities/local.json` grants IPC, the one property §1 rules out |
| Custom URL scheme (`wafflebase://`) for the OAuth callback on desktop | Any other app can register the same scheme. Loopback + PKCE is the RFC 8252 recommendation, and the CLI already has it. iOS, where a loopback listener does not survive the switch to Safari, does use the scheme, with PKCE answering the hijack (§11) |
| `cli/exchange` tokens injected as cookies from native code | Per-platform cookie APIs, and the shell would hold long-lived JWTs (§3) |
| OAuth inside the webview | Google refuses embedded user agents; GitHub sign-in without an address bar looks like phishing |
