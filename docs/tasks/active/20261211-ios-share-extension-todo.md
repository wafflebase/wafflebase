# iOS Share Extension — todo

Spec: [docs/design/ios-share-extension.md](../../design/ios-share-extension.md)

Share photos, files, links and text from other iOS apps to a Wafflebase
workspace's chat channel or folder.

## Items

- [x] Backend: `ShareToken` model + migration, mint/revoke under `/auth`,
      `ShareTokenGuard`, `/share/*` routes, tests
- [x] Frontend: `window.__WAFFLEBASE_SHARE__` while signed in, revoke on
      sign-out, tests
- [x] Shell (Rust, iOS): device id + Keychain item, mint trigger after
      frontend page load, delete on `/login`, host tests for the rules
- [x] Extension (Swift): `ShareExtension` target in `project.yml`, App Group
      entitlements, SwiftUI picker flow, streaming multipart upload
- [x] Docs: design doc, desktop-app.md §11 link
- [x] Verify: backend jest, frontend vitest, cargo test, simulator build

## Review

- Built by four parallel agents (backend, frontend, shell, extension) plus
  an integrator. The integrator fixed `user.id` decoded as `String` in Swift
  (the backend sends a number; every share would have failed) and a backend
  base URL that dropped its path.
- Verified: backend jest (share specs 68 tests, full suite green), frontend
  vitest, `cargo test` + clippy (host and iOS sim), ShareExtension and full
  app simulator builds, `pnpm verify:fast`.
- E2E against local Postgres + MinIO: mint 201; `wfs_` on `/workspaces` 401;
  JWT on `/share/me` 401; me/channels/folders 200; folder upload 201;
  channel upload 201 with the doc URL resolved into a card ref; revoke 204;
  then 401.
- Not verified: Keychain + `callAsyncJavaScript` on a signed simulator or
  device, and the share sheet UI end to end (needs a signed build with the
  App Group).
