# Android app on Google Play — plan

Ship the existing Tauri 2 shell (`packages/desktop`, already on the App Store
for iOS) as an Android app on Google Play, using parallel agents per
workstream.

Status: **plan — awaiting decisions (§ Open decisions) before any code.**

## Research summary (2026-12-10)

Four parallel research agents: iOS shell inventory, Android input risks,
backend audit, Play/Tauri external research.

- **The shell is mostly ready.** The Rust crate already splits
  `cfg(mobile)`/`cfg(desktop)`; deep-link and opener plugins support Android;
  sign-in uses the system browser + `wafflebase://auth/callback` + PKCE +
  cookie handoff, which ports as-is.
- **Existing bugs that break Android on day one**
  - `PLATFORM` (`desktop/src-tauri/src/lib.rs:87-95`) reports `"linux"` on
    Android.
  - `navigation::BUNDLED_ORIGIN` (`navigation.rs:65-69`) only checks
    `cfg!(windows)`; Android serves from `http://tauri.localhost`, so
    picker/handoff/offline pages fail `is_bundled`.
  - `isDesktopAppShell()` (`frontend/src/lib/desktop-shell.ts:17`) is
    `platform !== "ios"` → Android gets desktop history buttons and
    "open in new window".
  - Handoff origin `http://tauri.localhost` is accepted only via the Windows
    switch (`backend/src/auth/auth.controller.ts:91-137`); mobile preflight
    ignores it → 403 on deployments that turned it off.
  - Login page shows Google whenever enabled; Google OAuth is blocked in
    WebViews (`disallowed_useragent`) and Google has no `mode=mobile`.
- **Push is half the engineering effort.** Backend is APNs-only
  (`PUSH_PLATFORMS=['ios']`, hex-only token DTO, `aps` payload, `ApnsClient`);
  frontend bridge is `__WAFFLEBASE_APNS__` with `platform: "ios"` hardcoded.
  No schema migration needed (`PushDevice.platform` exists). No official
  Tauri FCM plugin — write a small Kotlin plugin.
- **Editor input is the biggest unknown.** Android has never been tested.
  Gboard/Samsung send `keyCode 229` for nearly every soft key and compose
  Latin words: sheets `isImeComposingKeyEvent` early-returns swallow
  Enter/Tab/arrows; docs hidden textarea is cleared after every commit
  (breaks autocap/autocorrect/Backspace context), has no `beforeinput`,
  mouse-only drag selection; Android fires native `contextmenu` on
  long-press → double-open with our 500ms timers (sheets, slides, chat).
  No Android/Pixel profile in any browser test.
- **Play constraints.** Target API 36 required (since 2026-08-31);
  16 KB page size (NDK r28+, enforced for updates 2027-02-01); AAB + Play App
  Signing; first upload manual; account deletion in-app + web URL; Data
  safety; "webview wrapper" spam risk → give reviewer a demo account.
  **Personal accounts need a 12-tester × 14-day closed test; organization
  accounts (D-U-N-S) are exempt.**
- **Tauri 2.13** (2026-12-07) fixes Android 16 predictive back and adds
  `androidTauriProtocolHostname`; upgrade from 2.12.6 first.
- **Mobile downloads**: blob / `<a download>` don't work on Tauri mobile
  (tauri#10280). Verify how iOS exports today and reuse that path.
- **Edge-to-edge** is forced at targetSdk 35+; Android WebView often reports
  `env(safe-area-inset-*) = 0` → inject insets from `MainActivity` as CSS vars.

## Open decisions

- [x] D1. Play account type — **personal** (decided 2026-12-10). Apple
      account is personal and the Chrome Web Store account is non-trader, so
      there is no D-U-N-S; susukang98@gmail.com has no Play Console account
      yet. Accept the 12-tester × 14-day closed test and run it as W8 QA.
- [ ] D2. Push in v1? (≈40% of effort; iOS has it.)
- [ ] D3. Form factors — phone only in v1, or tablets (≥768px gets the
      desktop editors with a soft keyboard — the riskiest input path).
- [ ] D4. Google sign-in on Android — hide it in v1, or add
      `mode=mobile` to the Google guard (system browser works; only the
      WebView is blocked).
- [ ] D5. Parallel isolation — git worktrees per agent (needed for true
      parallelism) vs sequential branches in the main checkout.

## Workstreams

Each stream = one branch + one PR (spec-to-pr / self-review / ship-pr).
`H` = human-only.

### W0 (H, start today — long lead time)
- [x] Create a **personal** Play Console account ($25 one-time) — done
      2026-12-10 (developer name "Youngteac Hong", matches App Store seller).
- [x] Proof of address (주민등록등본) + carrier identity check submitted
      2026-12-10; Google review pending (a few days).
- [x] Trader status: declared **non-trader** (2026-12-10).
- [ ] Verify access to a real Android device (sign in to the Play Console
      mobile app) — needs an Android phone.
- [ ] Verify contact phone number (unlocks after identity is approved).
- [ ] "Create app" stays disabled until all verifications above pass.
- [ ] Recruit 12+ closed testers now (aim for ~15 for margin). They must
      stay opted in for 14 consecutive days and actually use the app. Include
      Galaxy / Samsung Keyboard and Korean IME users so the test doubles as
      W4 verification.
- [ ] Firebase project + `google-services.json` (if D2).
- [ ] Generate upload keystore; store base64 in GitHub secrets.
- [ ] Reserve package name `io.wafflebase.app` in Play Console.

### W1 Shell foundation (blocks W2-shell, W3b, W5, W7)
- [ ] Design doc `docs/design/android-play-store.md`; update
      `desktop-app.md:65` and `ios-app-store.md:40` ("Android not planned").
- [ ] Upgrade `@tauri-apps/cli`/crates 2.12.6 → 2.13.
- [ ] `tauri android init`; commit `gen/android` (no secrets);
      `tauri.android.conf.json` (identifier, minSdk, versionCode,
      deep-link `wafflebase` scheme, targetSdk 36); add to `check` script.
- [ ] `PLATFORM = "android"`; `BUNDLED_ORIGIN`/`bundled_url` Android branch;
      Android twins of id/build-number tests in `lib.rs`.
- [ ] Activity `launchMode=singleTask` so the callback reaches the process
      holding nonce/verifier.
- [ ] Edge-to-edge insets: `MainActivity` → CSS vars;
      `max(env(...), var(--native-inset-*))` in `index.css`.
- [ ] Back button: close menus/dialogs before history (verify with 2.13).
- [ ] Frontend `isAndroidShell` / `isMobileShell`; fix
      `isDesktopAppShell`; server picker URL per platform
      (`ios-shell.ts:6`); gate change-server / open-in-new-window.
- [ ] Icons: drop `rm -rf icons/android` from `icon` script; adaptive icon;
      SplashScreen API.
- [ ] CI: Android lane in `ci.yml` (`ubuntu`, NDK r28+,
      `cargo clippy --target aarch64-linux-android`, debug APK build).

### W2 Sign-in (backend part can start in parallel with W1)
- [ ] Backend: explicit Android handoff origin decoupled from the Windows
      switch; report `providers.mobile.androidOrigin`; shell preflight
      honours it.
- [ ] Frontend login: hide Google in Android shell (or D4 option).
- [ ] Verify on device: `Sec-Fetch-Site: none` from Chrome/Custom Tab,
      302 → `wafflebase://` without a new gesture, Apple web flow.
- [ ] Optional: Custom Tabs instead of external browser (small Kotlin plugin).

### W3 Push (if D2)
- W3a Backend + frontend bridge (parallel with W1)
  - [ ] `PUSH_PLATFORMS=['ios','android']`; per-platform token validation
        (DTO + DELETE param); `environment` optional for Android.
  - [ ] `fcm.client.ts` (HTTP v1, service-account JWT); wiring in
        `push.module.ts`; enable service when APNs **or** FCM configured.
  - [ ] `buildPushMessage` → FCM payload (`data.path`, tag from collapse id,
        `channel_id`); delete row on `UNREGISTERED`/`NOT_FOUND`.
  - [ ] Env `FCM_*` documented in `backend/README.md`.
  - [ ] Frontend: platform-neutral `__WAFFLEBASE_PUSH__` bridge; keep
        `__WAFFLEBASE_APNS__` working for shipped iOS builds.
- W3b Shell (after W1)
  - [ ] Kotlin Tauri plugin: `FirebaseMessagingService`, POST_NOTIFICATIONS
        runtime permission, channel, tap → `tap_target`; reuse pure
        `may_ask_on`/`tap_target`/`token_allowed_for`.
- [ ] Devops: FCM Secret + env in `deployment.yaml` with release bump.

### W4 Android input hardening (parallel from day 1 — Chrome on emulator, no Tauri needed)
- [ ] Tooling first: Pixel Playwright profile; on-page event logger
      (keydown keyCode/key, beforeinput inputType, composition) for device
      sessions; emulator + `chrome://inspect` runbook.
- [ ] W4a sheets: 229 handling in `worksheet.ts:230,1285,5330` (use
      `beforeinput`/`input` for Enter/commit); `renderInput` innerHTML rewrite
      under Gboard composition; tablet `prime()` keyboard pop.
- [ ] W4b docs text editor (also slides/board text): textarea attributes
      (`autocapitalize`, `autocorrect`, `enterkeyhint`); keep IME context
      instead of clearing; `beforeinput` for `insertParagraph`,
      `insertReplacementText`, `deleteContentBackward`; touch drag selection.
- [ ] W4c gestures: dedupe native `contextmenu` vs long-press timers
      (sheets gestures, slides `armLongPress`, chat `use-long-press`);
      `user-select:none` on tablet slides; board double-tap → `dblclick`.
- [ ] W4d viewport: `use-keyboard-offset` under edge-to-edge;
      `interactive-widget=resizes-content`; mobile edit panel above keyboard.
- [ ] Notes/chat smoke (CodeMirror is low risk; chat Enter-sends under
      Gboard).

### W5 Downloads / file handling (after W1)
- [ ] Check how iOS shell exports files; reuse it on Android (save/share
      command) since blob downloads fail on Tauri mobile.
- [ ] `<input type=file>` incl. `multiple`+`accept=image/*` (wry#1349).

### W6 Store listing & compliance (parallel, mostly docs/H)
- [ ] Generalise `public/{privacy,terms,support}.html` (App Store → stores,
      APNs → + FCM/Google, Android settings); deletion web URL
      (`/support#delete`).
- [ ] Data safety answers, IARC rating, target audience, ads declaration,
      reviewer demo account, screenshots (phone [+ tablet]), feature graphic.

### W7 Release pipeline (after W1 + W0 keystore)
- [ ] versionCode policy (monotonic, aligned with iOS build number).
- [ ] Signed AAB build (aarch64 + armv7); verify 16 KB alignment with
      `bundletool`.
- [ ] Manual first upload to internal track; then `r0adkll/upload-google-play`
      workflow (service account) to internal/closed tracks.
- [ ] Add Play App Signing SHA-256 to `assetlinks.json` only if App Links
      are adopted later.

### W8 QA & launch (after all)
- [ ] Device matrix: Pixel (Gboard EN/KO) + Samsung (Samsung Keyboard KO),
      phone [+ tablet]; flows from W4 checklist; sign-in (GitHub/Apple);
      push tap routing; back button; insets; offline page; server picker.
- [ ] Start the closed-test track as soon as W7 produces the first signed
      AAB (manual first upload), so the 14-day clock overlaps W8 QA instead
      of following it. Ship W4/W8 fixes to the same track during the window.
- [ ] After 14 days: apply for production access (questionnaire, review up
      to ~7 days) → production submission.

## Parallel execution plan

```
Day 0      W0(H) ─────────────── account/D-U-N-S/Firebase/keystore ───────────┐
Wave 1     W1 shell  │ W2-backend │ W3a push backend │ W4 tooling→W4a..d │ W6   │
Wave 2     W2-shell+device │ W3b Kotlin push │ W5 downloads │ W7 pipeline       │
Wave 3     W8 device QA → closed test → submission  ◄────────────────────────────┘
```

- Wave 1 runs 5 agents with almost no file overlap (desktop/ + shell libs ·
  backend/auth · backend/push · editor packages · public/*.html).
- Serialise edits to `desktop/src-tauri/src/lib.rs` and
  `frontend/src/lib/*-shell.ts` through W1; later streams rebase on it.
- W4 splits by package (sheets / docs / gestures / viewport) — four agents,
  each with its own branch, because hotspots don't overlap.
- Every agent: own branch from `main`, TDD where testable, `/self-review`,
  PR; never `--amend`; no stash.
- Rough estimate: engineering 2–3 agent-weeks total, ~1.5 calendar weeks
  with parallel waves. With a personal account the calendar is bounded by
  the closed test: first AAB (~day 7-10) + 14 days + production review
  (≤7 days) ≈ 4-5 weeks to public launch.

## Review

(fill in after execution)
