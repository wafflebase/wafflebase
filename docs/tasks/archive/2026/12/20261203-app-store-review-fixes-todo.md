# App Store Review Fixes — Todo

Paired with [20261203-app-store-review-fixes-lessons.md](20261203-app-store-review-fixes-lessons.md).
Design: [ios-app-store.md](../../design/ios-app-store.md) §3, §6, §9.

Small fixes App Review and App Store Connect asked for on build 0.6.21.

## Plan

- [x] Account deletion findable (5.1.1(v)): "Account settings" in the
      account menu (`nav-user.tsx`) opens `/settings`; closes the phone
      sidebar sheet. Test: `nav-user.test.tsx`.
- [x] Privacy manifest: add EmailsOrTextMessages (chat, DMs) and DeviceID
      (APNs token), linked, not tracking, App Functionality. `lib.rs` test
      pins every collected type and refuses an unpinned extra.
- [x] `ITSAppUsesNonExemptEncryption` false in `Info.plist` and
      `project.yml`; test pins both. Checked the iOS dependency tree has no
      rustls/ring/OpenSSL (`cargo tree --target aarch64-apple-ios`).
- [x] Development team `WRGGVTC2RN` in `tauri.ios.conf.json` and the
      `DEVELOPMENT_TEAM` lines the CLI writes into `project.pbxproj`; test.
- [x] Build number: `bundle.iOS.bundleVersion` "2" in
      `tauri.ios.conf.json` (an integer counter, bumped per upload; the
      first TestFlight upload was 0.6.21), mirrored in `project.yml` and
      `Info.plist`; `lib.rs` test pins integer and agreement.
- [x] Desktop README: App Store release steps, build number, Transporter,
      April 2027 Xcode 27 SDK floor. Design doc §3/§6/§9 updated.

## Verification

- [x] Frontend lint + tests
- [x] `pnpm --filter @wafflebase/desktop test` and `check`
- [x] `cargo clippy` for `aarch64-apple-ios-sim`
- [x] `tauri ios build --debug --target aarch64-sim`: bundle `Info.plist`
      has `ITSAppUsesNonExemptEncryption` false, bundle manifest has both
      new types; the build left the checked-in project files unchanged.
- [x] `pnpm verify:fast`

## Review

- A sim build with `--build-number 7` produced `CFBundleVersion`
  `0.6.21.7` (four integers, over Apple's three) and wrote it into the
  checked-in `Info.plist`. Replaced with the `bundleVersion` counter: a
  sim build now gives `CFBundleShortVersionString` 0.6.21 and
  `CFBundleVersion` 2, and leaves the project files unchanged.
