# iOS Hangul Leaks Into the Next Cell — Lessons

- iOS Hangul does not use composition events, so every `isComposing` /
  `keyCode 229` guard is inert there. Reproduce on the simulator with an
  event log before reasoning from desktop IME behavior; the user can type
  into the simulator when osascript lacks accessibility access.
- An IME holds state the DOM cannot clear, and inside a WKWebView every
  element is the same UIKit text-input client: refocusing, swapping the node
  or toggling `inputmode` did not reset it. Only a commit key the IME sees
  itself does. Test one variable per round and record each failed attempt.
- A fix that looks environment-specific should key on the observed input
  behavior, not the user agent (iPadOS and Tauri iOS report `Macintosh`).
  The behavior check also found macOS Safari on the same path, which the
  real-device run then showed to be harmless.
- Replaying recorded event traces through the real `CellInput` gives a
  failing test for a platform-only bug without the platform; a small fake
  IME that chooses the recorded "leaked" or "clean" steps is enough.
- The interaction harness under StrictMode left a second Spreadsheet
  listening on `document`; a log with paired events per key is the tell.
- Editing the harness while the user is testing on it reloads their page
  through HMR. Finish scripted runs before handing over a manual round.

## Self-review log

- Round 1: 2 blocking. blast-radius (pasted Hangul flips the detector via
  WebKit's execCommand `beforeinput`): fixed with a paste guard + test.
  correctness (IME text flushed on commit lands in the next cell): disputed
  with the recorded logs (only one `insertParagraph` follows Enter on every
  device) and because widening the suppression would drop macOS Safari's
  first jamo, which arrives before its keydown. Minors: harness host cleanup
  fixed; Tab, Esc and the formula bar deferred as known limitations; arrow
  scroll answered by the measured unchanged scroll position.
- Round 2: the flush dispute was upheld (no guard in code, whatever the
  logs say). Fixed by widening the one-shot to everything the IME inserts
  for the released Enter, ending at its line break, which keeps macOS
  Safari's next jamo (it precedes its keydown, but follows the line break).
  The round-1 harness nit was wrong: `host.innerHTML = ""` in the
  late-initialize branch wiped the remounted instance's DOM; reverted, and
  the scripted engine run is what caught it.
- Round 3 (the bound; a first attempt hit the usage limit, all six lenses
  infra-failed, so it was re-run with `--force`): 3 blocking. A stale
  suppression (no line break ever comes on an unfocused re-primed input)
  could swallow the next keystroke or a later pointer paste/drop: fixed with
  a 100 ms lapse (`EnterAnswerWindowMs`; measured answers took 8–20 ms) +
  test. "Arrow commit has no flush guard": disputed in the PR body (logs
  show the next cell's bare jamo first after an arrow on iPad and macOS
  Safari; arming arrows would risk macOS Safari's pre-keydown jamo). Loop
  stopped at the bound; a human review takes it from here.
- Each widening a reviewer asks for opens a new staleness question. Bound a
  one-shot by the event that ends it *and* a measured time cap.
