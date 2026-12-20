# iOS Launch Logo — Task Tracking

The iOS app opens on a blank white launch screen, then a blank gap while the
shell probes the server, then the web boot splash's 40px pouring mark with
"Loading…", which reads as a spinner rather than a brand. Make a cold start
show the Facet mark from the first frame and hand it, without a visible
seam, through the shell and the web app to the first screen, then fade it
away (the Claude / ChatGPT pattern).

## First-pass contract (superseded by the Decision below)

- **Background:** light `#FFFFFF`, dark `#09090B` (the app's own background
  and `theme-color`, so the fade-out reveals no colour change).
- **Mark:** the Facet mark (`packages/desktop/src/mark.svg`), **72pt**
  square, fill light `#B8651A`, dark `#E08A3A`, all nine pockets lit.
- **Position:** centred on the **safe area** (both axes). No text on the
  launch screen.
- **Label:** the web side shows "Loading…" only after 1s, placed below the
  mark without moving it.
- **Scope:** iOS shell only (`window.__WAFFLEBASE_DESKTOP__?.platform ===
  "ios"`); browsers and the desktop app keep today's splash.

## Decision (2026-12-05): lockup A, native only

Compared three launch designs on the simulator (mark + wordmark centred,
wordmark at the bottom, centred on cream). The maintainer chose **A**: the
mark with the "Wafflebase" wordmark below it, the group centred on the safe
area, on the app background. The logo is **drawn natively only** and holds
still (no pour, no label): the web pages draw no logo of their own, so no
web frame can misplace it (see Review).

Revised contract:
- Mark 72pt, centre 26pt above the safe-area centre. Wordmark below it,
  16pt gap: Fraunces 500, `opsz` 144, -0.025em, 30pt, ink `#2A1E12` / dark
  `#FBF6EC`, drawn as vector outlines (no font at launch).
- `LaunchScreen.storyboard` is the single source: the shell inserts its
  view behind a clear webview.
- Pages over it (the bundled launch page, the frontend while it loads) are
  transparent; the frontend fades its first screen in over the lockup.

### Lockup A
- [x] Wordmark outlines → vector PDF imageset (any/dark), generated
      reproducibly beside the mark
- [x] Storyboard: lockup A; tests pin geometry and colours
- [x] Bundled launch page transparent on iOS; status text below the lockup
- [x] Frontend: transparent while loading on iOS, crossfade into the first
      screen, no web mark; tests
- [x] Re-record light/dark, signed-out and with a slow backend
- [x] Design docs (desktop-app §11, ios-app-store, DESIGN.md Loading)

## Plan (first pass)

### A. Native launch screen (`packages/desktop/src-tauri/gen/apple`)
- [x] `LaunchBackground` colour set (any/dark) and `LaunchMark` image
      (vector PDF or @2x/@3x PNGs, any/dark) in `Assets.xcassets`
- [x] `LaunchScreen.storyboard`: background = `LaunchBackground`, 72×72
      image centred on the safe area
- [x] Survives `tauri ios build` regenerating the project (`project.yml`)
- [x] Test pinning size, centring and colours

### C. Shell gap (`packages/desktop/src-tauri/src`, `packages/desktop/src`)
- [x] Webview background colour matches the contract (no white flash in
      dark mode)
- [x] Nothing blank between the launch screen and the frontend: the window
      opens at once on a bundled page drawn to the contract, then the
      server loads
- [x] `offline.html` "Connecting…" keeps the mark at the same spot
- [x] Rust / node tests

### B + D. Web handoff and exit (`packages/frontend`)
- [x] iOS boot splash drawn to the contract, as an overlay outside the
      React tree, so the route Loaders behind it do not shrink the mark
- [x] Mark starts lit and begins the pour; label after 1s
- [x] Dismiss when the first non-Loader screen is mounted (plus a timeout),
      with a ~250ms fade and slight scale; reduced motion: plain fade
- [x] Tests

### Integration
- [x] Build for the iOS simulator; record cold start in light and dark
- [x] `pnpm verify:fast`, desktop `check`/`test`/`lint`
- [x] `/self-review`, PR with Before → After (moved to the end) (#1248)

## Review

Simulator recordings (iPhone 16 Pro, iOS 18.5, production frontend build,
per-frame measurement of the mark):

- **Before:** launch screen plain white, a black frame at ~1.65s, ~2.3s of
  plain white, then a 40px pouring mark for ~0.3s.
- **After (lockup A):** the mark + "Wafflebase" lockup from the launch
  screen on, the mark held at 424.7–425.0pt (target 424.7, 26pt above the
  safe-area centre) until the crossfade, in six cold starts (light/dark,
  backend delay 0s/2s). No blank frame, no colour pop, no header under the
  status bar in the crossfades inspected frame by frame. With the server
  unreachable, the lockup stays and Can't reach + buttons appear below it.
- **Fixed on the way:**
  - a black frame (the window only existed after the probe answered);
  - a ~0.7–1s blank (a cross-origin `tauri://` → `http(s)://` navigation
    blanks WKWebView; the launch storyboard now sits behind a clear webview);
  - a 48pt jump (`contentInsetAdjustmentBehavior` automatic; now never);
  - a 14pt jump (a fresh WebContent process reads `env()` insets as 0 for
    ~100–150ms). The web now draws no logo, and the crossfade waits for two
    consecutive non-zero inset frames.
- **The first pass** (web overlay with a 72px pouring mark over a native
  mark) was replaced. The web mark could not be placed reliably during the
  inset window, and the maintainer chose a still, native-only lockup.
- **Not checked:** a signed-in cold start (needs a local GitHub login),
  VoiceOver, rotation.
