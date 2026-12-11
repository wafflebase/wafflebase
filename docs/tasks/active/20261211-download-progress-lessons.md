# Download progress — lessons

- On iOS, `dirs::download_dir()` resolves inside the app container; a file
  saved there "succeeds" yet the user can never find it. Check where a
  platform path actually lands before trusting a success log.

## Self-review

- Round 1: blocked on (1) browser zip buffering an unbounded batch, (2) per-
  file clicks in a Chromium shell (WebView2), (3) a 60 s shell timeout shown
  as "Saved", (4) FileDetail's panel mocked away in every test; blast-radius
  and security lenses failed on infra. Fixed all four: 512 MB zip parts,
  per-file saves only on WebKit shells, timeout → error, end-to-end
  `file-detail-downloads.test.tsx`. Also sanitised zip entry names.
- Lesson: "silence past a timeout" is a failure signal once the other side
  promises exactly one report; don't paint it as success.
