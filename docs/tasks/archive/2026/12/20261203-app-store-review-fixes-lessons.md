# App Store Review Fixes — Lessons

Paired with [20261203-app-store-review-fixes-todo.md](20261203-app-store-review-fixes-todo.md).

- `tauri ios build --build-number N` appends to the app version
  (`0.6.21.N`, more integers than Apple allows) and rewrites the checked-in
  `Info.plist`. Use `bundle.iOS.bundleVersion` as an integer counter
  instead, mirrored in `project.yml` and `Info.plist` so a build changes
  nothing. Check `git status` after any iOS build.
- The CLI writes `DEVELOPMENT_TEAM = "<team>";` at the end of each target
  build configuration; matching that exact form keeps a build from
  churning the `.pbxproj`.
- Keys added to `Info.plist` survive a build only if `project.yml` has them
  too (XcodeGen regenerates the plist); pin both in a test.
- An "only OS TLS" export answer is a claim about the dependency tree:
  verify with `cargo tree --target aarch64-apple-ios -i rustls` (and ring,
  openssl) rather than reading `Cargo.toml`.
