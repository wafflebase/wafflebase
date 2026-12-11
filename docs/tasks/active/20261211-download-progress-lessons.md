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
- Round 2: blocked on (1) a lone-file zip part's rejection escaping
  `saveZip` and stalling every later part, (2) a shell-refused download
  sending no event (60 s wait, then a misleading error). Fixed both: the
  lone-file branch catches, and the shell reports every refusal as
  `success: false`. Regression test for the chain.
- UI check (phone After shots, 393×659): the header's "1 of 3" read as one
  file done while fetched files waited for the zip, and the panel covered
  the viewer's zoom control. Header now counts files still arriving
  ("Downloading 2 files…" / "Saving…"); a cleanly saved batch leaves the
  panel after 8 s, a batch with a failure stays.
- Lesson: a promise chain used as a serial queue needs every link to settle;
  one rejection silently drops all later work.
- Round 3 (the bound): blocked on a zipped batch ignoring the shell's
  confirmation (WebView2 zips, so a refused zip still read "Saved"). Fixed
  by one `saveBlob` that settles a lone file or every row of a zip on the
  shell's report. No round 4: the fix is flagged for the human reviewer.
- Lesson: when two save paths exist, route both through one settle step —
  the round-1 fix added a second path without carrying the confirmation.
- Impeccable `polish` on the panel's download rows: zipped rows that had
  finished downloading read "Saving…" while waiting for the rest; they now
  read "Downloaded, waiting for the rest". Deferred: 24px Retry/X targets on
  touch (the panel's shared pattern with upload rows) and the panel covering
  the viewer's zoom bar while open (eased by the 8 s auto-dismiss).
