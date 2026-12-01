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

- [ ] C/D ios-shell: bundle ID override for iOS, regenerate `gen/apple`,
      opaque 1024px icon, `PrivacyInfo.xcprivacy`, a way back to the server
      picker on iOS, design doc and README.
- [ ] E1 apple-signin: Sign in with Apple (web + `mode=mobile`),
      env-gated, frontend button, shell sign-in interception.
- [ ] E2 account-deletion: delete my account (backend + settings UI),
      App Store 5.1.1(v).
- [ ] F1 push-backend: device registry, APNs sender (token auth, env-gated),
      fan-out from the notification module, frontend token hand-off.
- [ ] F2 push-ios: iOS APNs registration in the shell (Swift plugin),
      `aps-environment` entitlement, token hand-off and tap-to-open.
- [ ] Integrate: merge tracks, migrations, builds, tests.
- [ ] Review (security, correctness) → fix → verify; PR.

## Maintainer-only steps (need the account owner)

- Register App ID `io.wafflebase.app` with Push Notifications and Sign in
  with Apple; create an APNs auth key (.p8); create a Services ID and key
  for Sign in with Apple (web).
- App Store Connect: EU DSA trader status, Korea compliance info, create
  the app record.

## Review

(filled in at the end)
