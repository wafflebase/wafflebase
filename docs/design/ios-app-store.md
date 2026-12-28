---
title: ios-app-store
target-version: 0.7.0
---

# iOS App Store Readiness

## Summary

The iOS app is the desktop shell (`packages/desktop`) built for iOS
([desktop-app.md §11](desktop-app.md#11-mobile-ios)). It loads the chosen
server's frontend in a WKWebView. This document records what was added so
the app can be submitted to the App Store, one item per review concern.
It passed review and is live as
[id6842273939](https://apps.apple.com/app/id6842273939) (0.6.22 on
2026-12-10). App Store Connect's default "available on Apple silicon Macs"
was turned off that day, so a Mac runs the desktop `.dmg` rather than the
iPad layout in a window ([desktop-app.md §7](desktop-app.md)).


| App Store concern | Answer | Section |
|---|---|---|
| Own product identity | Bundle ID `io.wafflebase.app`, opaque icon | 1, 2 |
| Privacy manifest (required-reason APIs, data collected) | `PrivacyInfo.xcprivacy` | 3 |
| Usable without a menu bar | Change server… in three places | 4 |
| Guideline 4.8 (Sign in with Apple) | New `apple` provider, web and native | 5 |
| Guideline 5.1.1(v) (account deletion) | `DELETE /users/me` from settings | 6 |
| Guideline 4.2 (minimum functionality) | APNs push for every bell notification | 7, 8 |

Maintainer decisions: individual Apple Developer account, team
`WRGGVTC2RN`; worldwide distribution; push notifications are the 4.2
answer. Everything that needs the Apple account is configuration, listed in
§9.

### Goals

- Every item above implemented, tested, and off (or harmless) on a
  deployment that does not configure it.
- One shared contract between the shell, the frontend and the backend,
  written down here.

### Non-Goals

- Universal links, `ASWebAuthenticationSession` (still follow-ups of
  desktop-app.md §11).
- Per-user push preferences, Android, a native share sheet.

## Shared contract

- **Shell marker.** The shell's init script defines
  `window.__WAFFLEBASE_DESKTOP__ = Object.freeze({ version, platform,
  downloadEvents, launchScreen })`; `platform` is `"ios"`, `"macos"`, `"windows"` or
  `"linux"` (a compile-time `PLATFORM` constant in `lib.rs`). The frontend
  shows iOS-only UI for `platform === "ios"` (`ios-shell.ts`). Like
  `version`, it is a capability flag, not an identity: a page that fakes it
  only gets links that lead nowhere in a browser. `launchScreen: true`,
  present only in iOS builds that keep the launch screen behind a clear
  webview, is the capability the frontend checks before it loads
  transparently over that launch screen; without it (an older shell, the
  desktop) the frontend keeps its opaque boot splash. `downloadEvents:
  true` (every platform) says each download ends with a
  `wafflebase:download-finished` event ([desktop-app.md](desktop-app.md)
  §4).
- **Push token hand-off (shell → frontend).** When the shell has an APNs
  device token and the main window is on the chosen server's frontend
  origin, it runs, in that page and again after every frontend page load:
  `window.__WAFFLEBASE_APNS__ = { token, environment }` and
  `dispatchEvent(new CustomEvent("wafflebase:apns-token", { detail: { token, environment } }))`.
  `token` is lowercase hex; `environment` is `"sandbox"` or
  `"production"` (§8). Values are JSON-encoded into the script.
- **Registration (frontend → backend).** On that event or global, while
  signed in: `POST /push/devices { token, platform: "ios", environment }`
  with credentials; on sign-out `DELETE /push/devices/:token` before
  `POST /auth/logout`. Both idempotent.
- **Push payload.** `{ aps: { alert: { title, body }, sound: "default" }, path }`,
  `path` being a frontend path starting with `/`.
- **Tap.** The shell opens `<frontend origin> + path` only if `path` starts
  with `/` and not `//` and still resolves to the frontend origin after URL
  parsing; anything else opens the frontend root.
- **Apple provider.** Provider id `apple`; `GET /auth/apple`,
  `POST /auth/apple/callback`; `GET /auth/providers` reports `apple`,
  `desktop.apple` and `mobile.apple`. The shell intercepts the login page's
  `/auth/apple` link exactly like `/auth/github`.
- **Account deletion.** `GET /users/me/deletion` (preview) and
  `DELETE /users/me { confirmation }`, reached from `/settings` in every
  client; the account menu's Account settings opens `/settings` from any
  page (§6). The audit log keeps its rows without the person's name and
  email ([audit-log.md](audit-log.md)).

## Proposal Details

### 1. Bundle ID

The iOS app is its own App Store product, `io.wafflebase.app` (team
`WRGGVTC2RN`). It is set by `identifier` in `tauri.ios.conf.json` (merged
only for iOS builds) and by `project.yml` and the generated
`project.pbxproj`, which is what Xcode builds from. The desktop app keeps
`io.wafflebase.desktop`, which its config directory and signed updates
depend on. On iOS the server profile lives in the app's own container under
`Library/Application Support/io.wafflebase.app/`; the app is unreleased, so
there is nothing to migrate. `Info.plist` takes `CFBundleIdentifier` and the
URL type name (`$(PRODUCT_BUNDLE_IDENTIFIER).wafflebase`) from the build
setting, and the `wafflebase` scheme is unchanged. `lib.rs` tests pin both
identifiers. The APNs topic defaults to the same ID (§8).

### 2. App icon

The iOS AppIcon set comes from `app-icon.svg` on the tile's cream `#FFF8F0`,
full-bleed, because iOS applies its own mask. App Store Connect rejects a
1024px marketing icon with an alpha channel, even a fully opaque one, and
`tauri icon` writes RGBA files, so `pnpm icon` runs
`flatten-ios-icons.swift` (CoreGraphics) afterwards. `ios-app-icon.test.mjs`
(run by the desktop `check` script) fails if an alpha colour type or a
`tRNS` chunk comes back in any of the 18 PNGs.

The launch screen (`LaunchScreen.storyboard`) draws the lockup: the Facet
mark, 72pt, with the "Wafflebase" wordmark 16pt below it, the pair centred
on the safe area, on `LaunchBackground` (`#FFFFFF`, dark `#09090B`). Its
assets are written by `pnpm launch-assets` (`scripts/launch-assets.mjs`):
the colour set and two vector PDFs per appearance, `LaunchMark` (light
`#B8651A`, dark `#E08A3A`) from `src/mark.svg` and `LaunchWordmark` (light
`#2A1E12`, dark `#FBF6EC`) from `scripts/wordmark.svg`. No font exists at
launch, so the wordmark is outlines: Fraunces 500, `opsz` 144, 30pt,
extracted once by `scripts/wordmark-outlines.swift` (CoreText, macOS). The
PDFs carry no timestamp, so reruns are byte-identical, and
`ios-launch-screen.test.mjs` fails when the assets or the storyboard drift.
How the shell keeps this screen behind the webview until the first screen
is in [desktop-app.md](desktop-app.md) §11.

### 3. Privacy manifest

`PrivacyInfo.xcprivacy` is a Resource of the app target.

- `NSPrivacyTracking` is false, with no tracking domains.
- Collected data describes the official server, wafflebase.io, the app's
  default; a self-hosted server collects for its own operator. Declared,
  linked and for App Functionality: EmailAddress, Name, UserID (the
  account), PhotosorVideos and OtherUserContent (documents and uploads),
  EmailsOrTextMessages (chat channels and direct messages) and DeviceID
  (the APNs device token stored per user for push, §7).
  Unlinked: ProductInteraction for Analytics (Google Analytics when
  `VITE_GA_ID` is set); CrashData and PerformanceData for App Functionality
  (Sentry when `VITE_SENTRY_DSN` is set, `sendDefaultPii` false). Nothing is
  used for tracking.
- Required-reason APIs: only `NSPrivacyAccessedAPICategoryFileTimestamp`,
  reason `C617.1` (files inside the app container). Method: `nm -u` and
  `strings -a` on the **release** simulator binary. It imports `stat`,
  `fstat` and `lstat`, which Rust's `std::fs` calls (the download dedupe's
  `Path::exists`, `read_to_string`'s size hint for the server profile,
  `create_dir_all`), all inside the sandbox. Downloads are saved to the
  container's `Documents` (shown in the Files app through
  `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace`, which
  `Info.plist` and `project.yml` both carry and a `lib.rs` test pins), still
  inside the container, so `C617.1` still covers the dedupe's `stat`.
- `lib.rs` pins every collected type with its linked flag and purpose, and
  fails on an undeclared extra, so the manifest and the App Store Connect
  labels (§9) change together.
- Not declared, with reasons: system boot time (no `mach_absolute_time` or
  `systemUptime`; Rust's `Instant` uses `clock_gettime`, not on Apple's
  list), disk space (no `statfs`/`statvfs` or volume-capacity keys),
  UserDefaults (no reference in the Rust crates, the Tauri Swift API or the
  plugins), active keyboards. WebKit and other system frameworks are exempt.
- A debug binary contains extra selector strings (`systemUptime`,
  `activeInputModes`) from unstripped objc2 bindings; the release binary
  does not, so the scan must use a release build. Re-run it after
  dependency upgrades (the desktop README has the commands).
- The push work (§8) adds the objc2 UIKit and UserNotifications bindings;
  the scan should be repeated on a release build before submission.

- **Export compliance.** The app's only encryption is the OS's: TLS through
  `reqwest`'s `native-tls` (Security.framework on iOS; no rustls, ring or
  OpenSSL in the iOS dependency tree) and WebKit. `Info.plist` therefore
  sets `ITSAppUsesNonExemptEncryption` to false, so App Store Connect does
  not ask on every build. `project.yml` carries the same key, since
  `tauri ios build` reruns XcodeGen, which rewrites the plist; a test pins
  both. A dependency that brings its own cryptography reopens this answer.

### 4. A way back to the server picker

iOS has no app menu, so the picker is reached from three places: Change
server… on the offline page, on a failed sign-in (`signin.html`; without it
a server with mobile sign-in off, the default, was a dead end), and in the
frontend's account menu (`nav-user.tsx` → `change-server-menu-item.tsx`,
shown only for `platform === "ios"`), which calls
`location.assign("tauri://localhost/index.html")`. Before navigating, the
account-menu entry awaits `unregisterCurrentPushDevice` (§7), so the server
being left stops pushing to this device; the offline and failed-sign-in
entries are bundled pages that cannot reach that server, and their devices
age out instead (see Risks).

The navigation policy did not change. `navigation::decide` already allows a
same-window navigation to any URL on the exact bundled origin
(`tauri://localhost`, no port) and denies it as a new window. The hook
cannot see where a navigation comes from (wry passes only the URL), and the
shell's own navigations to `signin.html`, `handoff.html` and `offline.html`
go through it, so narrowing the rule to "frontend → picker only" would need
per-window tracking for no gain: the page that sent the window there stops
running; the bundled pages read no query string or fragment; `handoff.html`
hands over its code only while the shell has one staged for that window;
and lookalike origins (`tauri://localhost:1`, `tauri://evil`,
`https://tauri.localhost`) are denied or sent to the system browser, all
pinned by tests. A simulator run (iOS 18.5) confirmed WKWebView follows an
http(s) → `tauri://` top-level navigation and the picker's IPC works after.

### 5. Sign in with Apple (Guideline 4.8)

#### Flow

- `GET /auth/apple` (`apple-auth.guard.ts`, then `AuthController`) answers
  404 unless all of `APPLE_SIGNIN_CLIENT_ID`, `APPLE_SIGNIN_TEAM_ID`,
  `APPLE_SIGNIN_KEY_ID`, `APPLE_SIGNIN_PRIVATE_KEY` and an **https**
  `APPLE_SIGNIN_CALLBACK_URL` are set. It mints a secret and redirects to
  Apple's authorize endpoint with `response_type=code`,
  `response_mode=form_post`, `scope="name email"`, `state` and `nonce`.
- **Browser start:** `state` is the existing web state (`web.` +
  sha256(secret)).
- **Native start** (`?mode=desktop|mobile`) runs exactly the GitHub gates
  through the shared `nativeLoginStart()` in `github-auth.guard.ts`:
  cross-site refusal (mobile: only `none` or `same-origin`), the https gate,
  the `WAFFLEBASE_MOBILE_SIGNIN` opt-in, nonce and challenge required for
  mobile, and the confirmed consent click. `AppleLoginConfirmMiddleware`
  (a subclass of the middleware in `cli-login-confirm.middleware.ts`) shows
  the same consent page; the provider is signed into the confirm HMAC, so a
  click on the GitHub page cannot start Apple and vice versa. Then
  `CliAuthStore.createState` runs as for GitHub. `?mode=cli` answers 400:
  `wafflebase login` stays a GitHub flow.
- `POST /auth/apple/callback`, in order:
  1. Read and **always clear** the Apple state cookie.
  2. Check `state`: a web state must hash to the cookie; a native state
     must be a live `CliAuthStore` entry whose csrf hash matches the cookie
     (single-use; a `cli` entry is refused).
  3. `error` from Apple becomes `oauth_denied`.
  4. Redeem `code` at Apple's token endpoint. The client secret is an ES256
     JWT built with `node:crypto` (`iss` team, `sub` client id, `aud`
     `https://appleid.apple.com`, `kid` key id, 5 minutes).
  5. Verify the `id_token`: `alg` pinned to RS256 before any key lookup;
     key from Apple's JWKS (cached 6 h, an unknown `kid` refetches at most
     once a minute, a failed refetch keeps the cached keys); signature;
     `iss`, `aud`, `exp` (60 s skew); `iat` not in the future; `nonce`
     equal to `appleNonceFor(cookieSecret)` in constant time; `sub` present.
  6. Resolve the user, then end like GitHub: session cookies and a redirect
     to `FRONTEND_URL` (plus `returnTo`) for a browser, or a PKCE-bound code
     to the loopback or `wafflebase://auth/callback` for native, redeemed at
     `POST /auth/desktop/session` unchanged. The browser's session cookies
     are always `Secure` here, since the route exists only on an https
     callback; `useSecureCookies()` is not taught Apple's URL, for the
     reason it ignores Google's (it also gates the GitHub and CLI flows).
  Every failure after the state check goes where the login is waiting
  (`/login?error=…`, or the app callback with its nonce). Every redirect
  answering this POST, success included, is a 303 See Other: after a POST
  a 302 may keep the method and re-POST to `FRONTEND_URL`. Codes:
  `oauth_state`, `oauth_denied`, `apple_failed`, `no_email`,
  `unverified_email`, `email_conflict`, `bot_account`.
- `/auth/providers`: `apple` = configured; `desktop.apple` = `apple` and
  native login available; `mobile.apple` = that and the mobile opt-in.

#### Why `form_post` breaks the existing binding, and the replacement

Requesting name or email forces `response_mode=form_post`, so Apple's
return is a cross-site top-level POST, on which browsers withhold
`SameSite=Lax` cookies: neither the web state cookie nor the CLI state
cookie arrives. The Apple flow therefore uses its own cookie,
`__Host-wafflebase_apple_state` (httpOnly, `Secure`, `SameSite=None`,
`Path=/`, no `Domain`, 10 minutes), holding the secret behind `state` (or
the `CliAuthStore` csrf secret for a native start). The `returnTo` cookie is
written `SameSite=None; Secure` for Apple starts only; GitHub and Google
cookies are untouched.

Why this still stops login CSRF and replay:

- **Login CSRF.** An attacker's page can make the victim's browser POST to
  the callback, and the `None` cookie is sent, but the attacker's `state`
  and `code` come from the attacker's own login, so `state` fails against
  the victim's cookie, which is cleared on that attempt. The cookie cannot
  be read (httpOnly) or planted (`__Host-` blocks sibling-subdomain cookie
  tossing, which is also why the flow requires https).
- **Code injection.** The ID token `nonce` is derived from the same cookie
  secret (`sha256("wafflebase-apple-nonce:" + secret)`, domain-separated
  from the state hash). A code from someone else's Apple login, posted with
  this browser's state, carries their nonce and is refused. The nonce needs
  no server record, so the web flow works across replicas.
- **Replay.** The cookie is cleared on the first callback whatever the
  outcome; native states are single-use in `CliAuthStore`; Apple's code is
  single-use. The native consent page and PKCE are unchanged.

#### Identity

`User.appleSub String? @unique` (migration `20261202000000_user_apple_sub`).
Lookup is by `sub` first, because Apple need not resend the email and a
relay address may change. An unlinked sign-in requires `email`
(`no_email`) and `email_verified` true (`unverified_email`; Apple sends a
boolean or `"true"`), then runs the normal `findOrCreateUser` path with
`authProvider: 'apple'`, so the cross-provider `email_conflict` rule and bot
refusal apply; the `sub` is linked afterwards, and a failed link is logged
without costing the sign-in. A user linked to a different `sub` keeps it.
Private-relay addresses are verified emails and create separate accounts.
The display name comes from Apple's unsigned `user` JSON on the first
authorization (strings only, at most 100 characters), falling back to the
email's local part.

#### Shell

`navigation::Provider { GitHub, Apple }` gives `path()`, `id()` and
`display_name()`; `web_sign_in_provider(url)` matches `/auth/github` or
`/auth/apple` with no `mode`; `Decision::StartSignIn` carries the provider.
The login-page-only, same-window, secure-origin rules are unchanged.
`signin::start` reads `desktop.<id>` or `mobile.<id>` from
`/auth/providers`; both authorization URL builders take the provider.

The frontend shows "Continue with Apple" whenever `/auth/providers` reports
`apple`. Inside the app, if `mobile.apple` (or `desktop.apple`) is false,
the shell explains why after the click rather than hiding the button.
Google is different: no shell has a Google path at all, so the login page
does not render it inside an app (`desktop-app.md` §3 Sign-in).

### 6. Account deletion (Guideline 5.1.1(v))

#### Endpoints

- `GET /users/me/deletion` returns `{ deleteWorkspaces, leaveWorkspaces,
  blockingWorkspaces }`, each a list of `{ id, name, slug }`.
- `DELETE /users/me { confirmation }`: `confirmation` must be the account's
  email (trimmed, case-insensitive). 204 and expired session cookies on
  success; 400 wrong confirmation; 403 bot; 404 already gone; 409 with
  `blockingWorkspaces` and a message naming them. Throttled to 5 a minute.
- Both live in `account.controller.ts` (in `src/auth`, mounted at `/users`,
  because the architecture lint (`pnpm backend lint:arch`) forbids
  `src/user` importing `src/auth`, by absolute or relative path, and
  ending a session is auth's job); `account-deletion.service.ts` lives in
  `src/user`. Both use the JWT guard only: an API key acts for a workspace,
  not an account.
- The account settings have a Delete account section
  (`delete-account-section.tsx`): the dialog lists the workspaces to be
  deleted, left, or blocking (linked to `/w/:slug/settings#members`), then
  asks for the email, then does a full navigation to `/login`.
- Finding it: inside a workspace the sidebar's Settings is the workspace's
  (`/w/:slug/settings`), so the account menu (`nav-user.tsx`) has an
  Account settings item that opens the settings dialog over the current
  page, with Delete account under its Account category (`/settings`
  renders the same panel as a page), and closes the phone sidebar sheet. Without it, deletion was reachable only by typing the
  URL, which App Review reported under 5.1.1(v).

#### Rules per workspace

`planAccountDeletion` (`account-deletion.ts`, pure; bots never count as a
person):

1. **No other person in it:** the workspace is deleted with everything in
   it through its own cascades. Bot users bound to it are deleted after it.
   Blobs of file-backed documents are deleted best-effort after the commit,
   as a permanent document delete does. Yorkie documents and image-bucket
   objects are not removed; no existing delete path removes them either.
2. **The user is the only owner and others are members:** blocked with
   409. There is no role-change API (ownership moves only by an owner
   invite), silently promoting someone gives them a role nobody chose, and
   destroying the workspace would take the others' work.
3. **Anything else** (another owner, a plain member, an unowned workspace):
   the user leaves through `removeMemberInTx` (`member-teardown.ts`), the
   same steps as `WorkspaceService.removeMember`: their API keys there are
   revoked, their webhooks disabled (`creator_removed`) with queued
   deliveries stopped, their chat-channel memberships, owned bots and
   content-quoting notifications removed, an emptied private channel
   deleted, `member.removed` emitted, chat membership announced after the
   commit.

In surviving workspaces, documents, folders and chat messages stay without
an author (existing `SetNull` keys). Rows whose creator is required and
`Restrict` (share links, template listings, data-source authors) pass to
the earliest-joined remaining owner, else the earliest remaining person, as
`claimGithubWorkspaces` attributes authorless documents; with nobody left
the row is deleted. Personal rows go: all API keys, invites the user
created, and through cascades memberships, notifications to them, pairing
codes, agent tasks, template reports, doc styles, chat memberships, and
`PushDevice` rows (§7).

#### Concurrency and sessions

Everything runs in one interactive transaction (60 s timeout). The user's
workspace rows are locked `FOR UPDATE` first; inserting a member takes a
`KEY SHARE` lock on the workspace through its foreign key, so a concurrent
invite accept waits and nobody joins between plan and delete. The plan is
computed inside the transaction, so a 409 rolls back. Blob deletion and the
chat announcement run after the commit.

JWTs are stateless, so `jwt.strategy.ts` now loads the user by primary key
and refuses a missing user or a bot: one primary-key read per JWT request,
including optional-auth routes, accepted for an immediate cut-off instead
of up to an hour. `/auth/refresh` already refused a missing user; Yorkie
webhook tokens fail on the membership re-check; the cookie helpers moved to
`auth-cookies.ts` so both controllers expire sessions the same way.

#### Revoking Sign in with Apple

Apple's deletion guidance under 5.1.1(v) asks an app that offers Sign in
with Apple to revoke the user's tokens when the account is deleted. The
token endpoint's `refresh_token` is therefore kept: each Apple sign-in
stores it sealed (AES-GCM, the webhook-secret key
`WAFFLEBASE_SECRETS_ENCRYPTION_KEY`, falling back to
`DATASOURCE_ENCRYPTION_KEY`) in `User.appleRefreshToken`, replacing the
previous one; without a key it is not kept and a warning is logged. After
the deletion transaction commits, `AccountDeletionService` returns the
sealed token and `AccountController` (in `src/auth`, since `src/user` may
not import the Apple client there) posts it to Apple's `/auth/revoke` with
the ES256 client secret. Like blob cleanup this is
best effort: a failure is logged and never undoes the deletion. Accounts
from before this change have no stored token until their next Apple
sign-in.

### 7. Push: backend

#### Model

`PushDevice { id, userId → User (onDelete Cascade), token @unique,
platform, environment, createdAt, lastSeenAt }` with
`@@index([userId, lastSeenAt])`, migration `20261202000001_push_devices`
(ordered after the Apple column; the tables are independent).

#### Registration

`POST /push/devices { token, platform: "ios", environment }` returns 204.
It upserts by token and moves the token to whoever registered it last,
since a token names one install. A user keeps at most 10 devices; past
that, the least recently seen are deleted. `DELETE /push/devices/:token`
returns 204 and deletes only the caller's own row (`deleteMany` by user and
token), so it is safe twice. Both routes need the session cookie (an API
key has no device), are limited to 30 a minute per user, and validate the
token against `/^(?:[0-9a-f]{2}){8,100}$/` (Apple says token length can
vary). Registration works while APNs is unconfigured, so turning it on
later reaches existing devices.

Frontend: `PushDeviceHost` (`push-device-host.tsx`, mounted in
`PrivateRoute` beside the chat stream host) registers the token found on
the global or received in the event (`apns-token.ts`), lowercases it,
registers each token/environment pair once per page, and retries on the
next hand-off after a failure. `push-devices.ts` uses plain `fetch`, so a
background call never redirects to login. `logout()` sends the `DELETE`
before `POST /auth/logout`, while the session still identifies the owner.

#### Fan-out

`NotificationService.insert` switched from `createMany` to
`createManyAndReturn` (`skipDuplicates`, `select id`), so only rows actually
written are pushed; a repeated report absorbed by the unique index pushes
nothing. After the badge updates it calls `void push.notifyCreated(ids)`,
which is not awaited and never throws: a push can neither fail nor delay a
notification. When APNs is off, `notifyCreated` returns before reading the
database. `PushModule` imports nothing; `NotificationModule` imports it.

#### Content (`push-message.ts`)

- title: the bell's sentence, `notificationSentence` from
  `@wafflebase/core/notification` (the same function the bell calls),
  falling back to "X sent you a notification" for unknown types; at most
  178 code points.
- body: the row's cleaned preview (≤200 characters), else empty; at most
  400 code points.
- path: the bell row's link, `notificationHref` from the same module; `/`
  where the bell has none. Every path starts with exactly one `/` and its
  ids are URL-encoded.
- `thread-id`: `doc:<id>`, `chat:<channelId>`, else `workspace:<id>`.
- `apns-collapse-id` only where a newer push makes the older stale:
  `webhook:<id>`, `template:<documentId>`.
- Over 4096 bytes, `path` becomes `/`, then the body empties.

#### APNs sender (`apns.client.ts`, Node `http2` and `crypto` only)

- ES256 provider JWT (`kid` header, `iss` team, `iat`), IEEE-P1363
  signature, cached 50 minutes (inside Apple's 20–60 window) and dropped
  early on `ExpiredProviderToken` / `InvalidProviderToken`.
- One lazy HTTP/2 session per host (`api.push.apple.com`,
  `api.sandbox.push.apple.com`), chosen by each device's environment;
  dropped on error, goaway or close; unref'd; closed on shutdown.
- Headers: `authorization: bearer <jwt>`, `apns-topic`,
  `apns-push-type: alert`, `apns-priority: 10`, optional collapse id
  (hashed if over 64 bytes). 10 s timeout per request.
- Failure handling: 410, `Unregistered` or `BadDeviceToken` delete the
  device; for a 410 only rows whose `lastSeenAt` is before APNs's timestamp,
  so a reinstall that re-registered the same token survives. Other refusals
  are logged with the first 8 characters of the token and the device kept.

#### Config

`APNS_KEY_ID`, `APNS_TEAM_ID` (`WRGGVTC2RN`), `APNS_PRIVATE_KEY` (the .p8
PEM text; literal `\n` accepted), `APNS_TOPIC` (default
`io.wafflebase.app`). All unset: one info line at boot, push is a no-op.
Partly set or a non-EC key: one warning naming the problem, push is a
no-op, the server still starts.

#### Security

Moving a token on registration lets a device owner switch accounts; holding
another device's token only sends one's own notifications to it, never
someone else's. The device cap bounds pushes per notification. The preview
reaches the lock screen, as it reaches the bell.

### 8. Push: iOS shell

`push.rs` holds the pure rules and the Tauri side; `push/ios.rs` the native
glue, using the objc2 crates tao and wry already link (no plugin, no new
crates, no Swift step). `lib.rs` calls `push::install` in `setup` and
`push::frontend_loaded` on main-window frontend page loads, both under
`cfg(target_os = "ios")`.

- **Delegates.** In `setup` the shell sets a notification-center delegate
  (leaked on purpose: the center holds it weakly) and adds
  `application:didRegisterForRemoteNotificationsWithDeviceToken:` and
  `…didFailToRegister…` to tao's app delegate class with `class_addMethod`
  (tao implements neither; if a later tao does, the add fails and is
  logged). The native side only reports events to a sink; `push.rs`
  decides.
- **Cold start.** `setup` runs inside `didFinishLaunchingWithOptions` only
  while `Info.plist` has no `UIApplicationSceneManifest`; with one, the tap
  that launched the app would be lost. A test pins that in both
  `Info.plist` and `project.yml`.
- **Permission.** Never at launch. After each main-window frontend page
  load, a task reads the window URL every 2 s for up to 20 s; the first time
  it is on the frontend origin and off `/login`, it requests alert and sound
  authorization, once per run (the frontend leaves `/login` on the client,
  which fires no page load). Once answered, iOS replies without a prompt,
  so later launches re-register silently as Apple recommends. Granted →
  `registerForRemoteNotifications` on the main thread. The shell cannot see
  the httpOnly session, so a signed-out user on a public page may also be
  asked.
- **Hand-off.** Token = lowercase hex; the script of the shared contract is
  evaluated when the token arrives (only if the window is on the frontend
  origin) and again on every frontend page load.
- **Environment.** Derived from the signing profile, which gives the
  contract's answer for debug builds and is also right for a release build
  signed for development: the embedded provisioning profile with
  `aps-environment` production → `"production"`; development or absent →
  `"sandbox"`; no profile → `"sandbox"` on the simulator, else
  `"production"` (App Store, TestFlight). Labelling a development-signed
  token `"production"` would get `BadDeviceToken` and delete the device.
- **Tap.** Only the default action counts. `userInfo["path"]` goes through
  `tap_target` (the contract's rule; the post-parse origin check also
  catches `/\host` and `/\t/host`). The tap is held as pending: if the
  window is on the frontend it navigates at once, otherwise the next
  frontend page load takes it, which covers a cold start before the server
  answered and the offline, picker or sign-in pages. The navigation still
  passes `on_navigation`. A tap opens on the currently chosen server.
- **Which servers get the token.** A token alone was enough to move a
  device to another account (`register` upserts on the token), and any
  server the user picks sees it. Pushing to `io.wafflebase.app` needs the
  APNs key of the team that ships the app, so only the official server can
  use a token. A release build therefore asks for permission and hands the
  token only on `https://wafflebase.io` and on origins named in the
  comma-separated `WAFFLEBASE_PUSH_ORIGINS` when the app is built; a debug
  build hands it to any server for local development. A per-install secret
  would not help (it reaches a hostile server the same way), and a
  per-origin one has a first-claim race the server cannot settle.
- **Foreground.** `willPresent` shows banner, list and sound.
- **Entitlement.** `aps-environment` is `development` in
  `wafflebase-desktop_iOS.entitlements` and in `project.yml` (`tauri ios
  build` reruns XcodeGen and rewrites the file). An App Store export
  re-signs with the distribution profile, whose value is `production`; the
  checked-in `ExportOptions.plist` (method `debugging`) is for development
  builds only.
- **Why not a plugin.** `tauri-plugin-notification` 2.x has no remote
  push; `tauri-plugin-mobile-push` sets the delegate lazily and loses
  cold-start taps; `tauri-plugin-push-notifications` is a young
  single-author crate. Both deliver only to JS, which the remote frontend
  cannot call (it has no IPC by design).

### 9. Maintainer-only steps (Apple account)

1. Register the App ID `io.wafflebase.app` under team `WRGGVTC2RN` with the
   Push Notifications and Sign in with Apple capabilities, and create
   development and distribution provisioning profiles. The team is set in
   `tauri.ios.conf.json` (`bundle > iOS > developmentTeam`), which the CLI
   writes into the project as `DEVELOPMENT_TEAM`, so no
   `APPLE_DEVELOPMENT_TEAM` is needed.
2. Create an APNs auth key (.p8); set `APNS_KEY_ID`, `APNS_TEAM_ID`,
   `APNS_PRIVATE_KEY` on the deployment.
3. Create a Services ID grouped with the App ID (`APPLE_SIGNIN_CLIENT_ID`),
   register the backend domain and `https://<backend>/auth/apple/callback`,
   create a Sign in with Apple key; set the five `APPLE_SIGNIN_*` variables.
4. Turn on `WAFFLEBASE_MOBILE_SIGNIN=true` on wafflebase.io once the app
   ships, and set `WAFFLEBASE_SECRETS_ENCRYPTION_KEY` (64 hex characters)
   if it is not set, so Apple grants can be revoked on deletion (§6). Run
   the new migrations on deploy.
5. Build release iOS archives with `WAFFLEBASE_PUSH_ORIGINS` set if a
   server other than wafflebase.io should get push (§8).
6. Export the release archive for App Store Connect (not `debugging`):
   bump the integer `bundle > iOS > bundleVersion` (`CFBundleVersion`) in
   `tauri.ios.conf.json`, `project.yml` and `Info.plist`, and the share
   extension's two version keys in `project.yml` and its own `Info.plist`
   to match the app's (a `lib.rs` test fails when they drift), run
   `tauri ios build --export-method app-store-connect` (no
   `--build-number`, which appends a fourth component to the version), and
   upload the `.ipa` with Transporter (desktop README, iOS release).
7. App Store Connect: app record, privacy labels matching §3 (drop
   ProductInteraction or CrashData/PerformanceData if wafflebase.io does not
   set `VITE_GA_ID` / `VITE_SENTRY_DSN`), EU DSA trader status, Korea
   compliance information.

### Risks and Mitigation

| Risk | Mitigation |
|---|---|
| Apple's cross-site `form_post` cookie handling differs from unit tests | Verify once in Safari, iOS Safari and Chrome with a real Services ID; Apple sign-in needs https, so local dev uses a tunnel |
| Push token hand-off, banner and tap untested end to end | Manual run with `xcrun simctl push` (desktop README) and a signed device build before submission |
| A session that expires without sign-out, or Change server from a bundled page, leaves the device registered | It keeps getting that user's pushes until a sign-in moves the token or APNs reports it dead; a follow-up can prune devices older than the refresh-token lifetime |
| JWT validation now reads the user on every request | Primary-key read; swap in a cache or denylist if it shows up in latency |
| Required-reason API set changes with dependencies | Re-run the release-binary scan before each submission |
| Guideline 4.2 still judged thin | Push plus native sign-in and offline handling; share sheet and Files export remain options |

## Alternatives Considered

- **Universal-link callback.** Needs an `apple-app-site-association` file on
  every self-hosted domain; rejected in desktop-app.md §11.
- **Promoting a member when the sole owner deletes their account.** Gives
  someone a role nobody chose; blocking with a 409 and a link to members
  settings is explicit.
- **A Tauri push plugin.** See §8; local objc2 glue handles cold-start taps
  and adds no crates.
- **`SameSite=Lax` state cookie for Apple.** Not sent on Apple's cross-site
  POST; `SameSite=None` plus the cookie-derived nonce keeps the binding.
