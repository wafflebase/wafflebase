# Homepage: workspace chat and the iOS app — lessons

- The repo's own records can lag a launch: on 2026-12-10 the iOS app was
  reported shipped, yet `packages/desktop/README.md` and
  `docs/design/desktop-app.md` still said "not released". Marketing copy
  needs the external fact (App Store URL) from the maintainer, not an
  inference from the repo.
- Draw chat claims from `packages/documentation/collaborate/chat*.md`
  (fact-checked against code), not from `docs/design/chat.md`, which
  describes unbuilt CLI/API surfaces.
- App Store Connect turns on "iPhone and iPad apps on Apple silicon Macs"
  (and Vision Pro) **by default** for a new iOS app. A web-shell app with
  its own desktop build ends up with two competing Mac experiences unless
  someone unchecks it. Check that page whenever an iOS app ships next to a
  desktop app.
