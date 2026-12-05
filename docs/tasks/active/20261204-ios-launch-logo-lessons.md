# iOS Launch Logo — Lessons

- **Measure the seam on video, not in a browser.** Each agent verified its
  piece in Chromium/WebKit at 393×852, where every piece looked right. Only a
  simulator recording (`simctl io recordVideo`, frames extracted with
  AVAssetImageGenerator, the mark's bounding box measured per frame) showed
  the black frame, the white gap and the 48pt jump. A handoff spans three
  owners, so only the integrated run can prove it.
- **WKWebView's first viewport excludes the safe area.** With the default
  `contentInsetAdjustmentBehavior = automatic`, `innerHeight` was 778pt (874
  minus the 62+34pt safe areas) for the first ~470ms, while
  `env(safe-area-inset-*)` already reported 62/34. So anything centred with
  `env()` padding sat 48pt high, then jumped. wry/tao do not set the
  behaviour; the shell sets it to `never` (as Capacitor does), and the pages
  place themselves with `env()`.
- **A cross-origin navigation blanks the webview until the new page
  paints.** Moving `tauri://` → `http(s)://` swaps the web process, so
  WebKit drops the old page's layers and shows only the webview background
  for ~0.7s, even against a production build. Waiting for the launch page to
  load does not help. Instead, draw the mark natively behind a transparent
  webview, so whatever WebKit leaves blank still shows the mark.
- **Probe the viewport from the page with a beacon.** No Web Inspector was
  needed: a temporary inline script `fetch`ed `innerHeight` and the insets to
  a local proxy every frame, and the proxy logged them.
- **Check who owns a port before trusting `localhost`.** Another checkout's
  backend was on `*:3001` over IPv6 while my proxy was on `127.0.0.1:3001`,
  and WebKit resolved `localhost` to `::1`. The frontend then showed
  "You're offline", which looked like a regression and was not.
- **`cmd; echo exit=$?; tail` reports tail's status.** A background wrapper
  printed exit 0 for a failed `verify:fast`. Read the logged `exit=` line,
  not the task's status.
- **Draw shared brand art in one place.** Three layers each drew the mark
  (storyboard, bundled page, web overlay), so every WebKit timing quirk
  became a seam to chase. Drawing it once natively, with transparent pages
  over it, removed the class of bug instead of the instances. Rendering
  `LaunchScreen.storyboard` itself behind the webview keeps that one place
  the storyboard.
- **Test a detector on a known positive before trusting a clean result.**
  An automated check for "header under the status bar" reported clean on
  the final runs. On a recording with a known glitch it also reported
  clean (the header is faint mid-fade), so it proved nothing. The frames
  had to be read by eye.
- **Let the maintainer compare real builds, not descriptions.** Three
  launch designs were swapped into one built `.app` (compiled storyboard +
  `Assets.car`, ad-hoc re-signed). The choice took one look, where a
  written option list had not settled it.

## Self-review

- Round 1: correctness and blast-radius both blocked on one defect.
  `contentInsetAdjustmentBehavior = never` lasts for the webview's life, but
  only `offline.html` handled the safe area. Fixed: every bundled page sets
  `viewport-fit=cover` and the shared body pads by `env(safe-area-inset-*)`
  (16pt minimum, so the desktop is unchanged). A test pins both. The picker
  on the simulator sits clear of the status bar.
- Round 2: three blocking findings, all fixed.
  - The crossfade could start before `<Navigate>`'s passive effect moved
    history. It now waits for the condition on two consecutive frames, with
    a no-`act()` test.
  - A bundle that never ran left the launch screen up forever. A watchdog
    in `index.html`'s own script now restores the boot splash at 10s.
  - The PDF generator had no oracle. An interpreter now checks the drawn
    shapes against mark.svg/wordmark.svg; seven mutations each fail it.

  Non-blocking findings fixed along the way:
  - the timeout no longer needs rAF;
  - the launch-wait flag is reset and cleared only by the launch page;
  - a timed-out launch page is still replaced, not pushed;
  - only iOS opens on the launch page.

  One rejected on evidence: "`wait_until` can miss a notification". We
  only wake with `notify_waiters`, which tokio delivers to a `Notified`
  from creation (notify.rs:529). A test now pins that.
- Round 3 (the bound): three blocking findings, all fixed after the round,
  with no fourth round.
  - An older iOS shell would show a blank load, because the frontend
    deploys apart from the app. The marker now carries `launchScreen`, and
    the frontend gates on it.
  - Any inner Loader held the whole screen. Now only page-level Loaders
    hold.
  - offline.js's reveal logic is now executed in a VM test.

  Lesson: a page that goes transparent relies on what the native layer
  draws behind it. Gate it on a capability the shell declares, never on
  the platform alone.
- Impeccable `harden` (launch flow, findings only), two findings.
  - A long server address in "Can't reach …" had nothing to break at.
    Fixed with `overflow-wrap: anywhere` on the status and a test; checked
    on the simulator with a 48-character hostname.
  - Deferred: in landscape or on a short screen, the status under the
    lockup can push the buttons below the fold. The safe-area box scrolls,
    so they stay reachable.
