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
- Self-review UI check (Impeccable polish + clarify, 393px iPhone UA and
  keyboard-only at 1440): fixed weak/mismatched focus rings on the chat
  tabs and ruled links (now the shared `focus-ring` utility), made the
  screenshot region a tab stop only when it actually pans, tightened four
  copy lines (bot caption, search title, Files wording, "Coming later"),
  and quieted "Mac install notes" on phones so the App Store badge leads.
- A screenshot made for a 1280px frame is unreadable at 390px. Decide the
  phone treatment (pan, crop, or a phone capture) when planning captures,
  not after the visual pass.
