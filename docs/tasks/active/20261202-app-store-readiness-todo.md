# App Store readiness (iOS app)

Goal: make the iOS app (#1218) submittable to the App Store, in one PR,
built by a parallel multi-agent workflow (one worktree per track, then an
integration merge, review panel, fix, verify).

Decisions (2026-12-02, from the maintainer):

- Seller: individual account (team `WRGGVTC2RN`).
- iOS bundle ID: `io.wafflebase.app`. Desktop keeps `io.wafflebase.desktop`.
- Guideline 4.2 answer: push notifications (mentions, comments, and the
  other in-app notifications the backend already records).
- Distribution: worldwide (EU included; the DSA trader form is the
  maintainer's to fill in App Store Connect).

Resuming after a usage-limit stop: re-run the workflow with
`resumeFromRunId` (completed agents replay from cache); each track also
commits to its own branch `app-store/<track>`, so finished tracks survive.

## Tracks

- [x] C/D ios-shell: bundle ID override for iOS, regenerate `gen/apple`,
      opaque 1024px icon, `PrivacyInfo.xcprivacy`, a way back to the server
      picker on iOS, design doc and README.
- [x] E1 apple-signin: Sign in with Apple (web + `mode=mobile`),
      env-gated, frontend button, shell sign-in interception.
- [x] E2 account-deletion: delete my account (backend + settings UI),
      App Store 5.1.1(v).
- [x] F1 push-backend: device registry, APNs sender (token auth, env-gated),
      fan-out from the notification module, frontend token hand-off.
- [x] F2 push-ios: iOS APNs registration in the shell (objc2 glue, no plugin),
      `aps-environment` entitlement, token hand-off and tap-to-open.
- [x] Integrate: merge tracks, migrations, builds, tests.
- [ ] Review (security, correctness) → fix → verify; PR.

## Maintainer-only steps (need the account owner)

- Register App ID `io.wafflebase.app` with Push Notifications and Sign in
  with Apple; create an APNs auth key (.p8); create a Services ID and key
  for Sign in with Apple (web).
- App Store Connect: EU DSA trader status, Korea compliance info, create
  the app record.

## Integration (2026-12-02)

- Merged `app-store/ios-shell`, `apple-signin`, `account-deletion`,
  `push-backend`, `push-ios` into `feat/app-store-readiness` (`--no-ff`).
- Conflicts: `auth.controller.ts` imports (account-deletion moved the
  cookie helpers to `auth-cookies.ts`; Apple still needs
  `webOAuthStateMatches`) and `docs/tasks/README.md` (both task rows kept).
- Both new migrations used `20261202000000`; the push one is now
  `20261202000001_push_devices`. A fresh scratch DB applies all migrations
  and `prisma migrate diff` reports no drift.
- Contract checked across tracks: marker `{ version, platform }`,
  `wafflebase:apns-token` + `__WAFFLEBASE_APNS__`, `POST /push/devices`
  payload, tap path rule, provider id `apple`. The push-ios README example
  now uses `io.wafflebase.app`.
- Design doc: [ios-app-store.md](../../design/ios-app-store.md), linked
  from the design index and desktop-app.md §11.

## Review

(filled in at the end)
