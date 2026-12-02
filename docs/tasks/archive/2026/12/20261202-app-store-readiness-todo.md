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
- [x] Review (security, correctness) → fix → verify; PR (#1225).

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

- Workflow: five tracks in worktrees, integrated with four conflicts (one
  migration renamed to keep order), a two-lens review whose three real
  findings were fixed (Apple grant revocation on deletion, push unregister
  on Change server, push tokens only to servers that can push).
- Self-review: round 1 (7 blocking: 6 fixed, 1 disputed), round 2 (4: 3
  fixed, token proof of possession deferred to the PR), round 3 did not run
  (usage limit) — to re-run after the refill.
- Found on the way: backend `lint:arch` matched 7 of 449 files, so the
  layering rule never ran (repaired); frontend `lint:arch` has the same bug
  (8 of 854 files, 51 problems when run) — follow-up.
- Not verified: real Apple sign-in, revocation, and push delivery; they
  need the Apple account steps in `docs/design/ios-app-store.md` §9.
