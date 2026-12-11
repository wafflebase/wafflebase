# iOS mobile shell — lessons

- Parallel agents sharing one working tree need file ownership *and*
  a compile contract: the scaffold agent gated `lib.rs` for iOS but could
  not fix `signin.rs` (another agent's file), so the iOS target stayed
  broken until the dependent agent ran. Run agents that must agree on a
  crate's compile surface in sequence, not in parallel.
- `tauri ios init` installs Homebrew tools (xcodegen, cocoapods,
  libimobiledevice), and libimobiledevice unlinks openssl@3. Warn the user
  before running it on their machine.
- A cfg-gated crate needs a check for each target: host clippy passing says
  nothing about `--target aarch64-apple-ios-sim`.
- Inherited gates may not cover a new mode: the consent middleware ran
  before the guard's `Sec-Fetch-Site` check, so the guard never saw a
  cross-site start. When adding a mode, trace where each existing check
  runs relative to the new path.
- Compiling for a target is not running on it: the crate passed clippy for
  iOS, yet the first simulator launch was broken by a desktop window size
  that iOS applies to the webview frame. Audit builder calls (size,
  position, decorations) when gating for mobile, and launch before calling
  a spike done.

## Self-review log

- Round 1: blocked on 5 (correctness, test-adequacy, security). Fixed: mobile
  sign-in made opt-in (`WAFFLEBASE_MOBILE_SIGNIN`), `same-site` refused for
  mobile starts, behavioural test for the iOS new-window script. Disputed:
  the iOS handoff `Origin` (same WKURLSchemeHandler origin the shipped macOS
  app posts from); the device check stays a known limitation.
- Round 2: blocked on 3. Fixed: the mobile consent page is now shown only to
  a `Sec-Fetch-Site: none` start (a same-origin link was one tap from a
  code), and the guard refuses an unconfirmed mobile request. The `Origin`
  rebuttal was upheld on paper, so I measured it: a simulator probe logged
  `Origin: tauri://localhost` from a bundled page; that measurement is the
  rebuttal now. Disputed client impersonation as the RFC 8252 §8.6 residual
  risk, behind opt-in and consent.
- An empirical question (what header does iOS WebKit send?) is settled
  faster by a 5-minute probe build than by arguing from source.
- Round 3 (the bound): the two disputes were upheld again, so the loop
  stopped. The panel adjudicates on the diff alone and cannot weigh an
  out-of-diff measurement, so a probe result belongs in the PR body for a
  human reviewer as well as in a rebuttal.
- Safe-area padding on `body` vanishes whenever a Radix sheet or dialog is
  open: its scroll lock (`react-remove-scroll-bar`) rewrites body padding.
  Put page-level insets on `#root`, and pad `fixed` edge surfaces
  themselves; a caller's `p-0` (the sidebar sheet) silently drops a
  primitive's inset, so check those overrides.
- A local Yorkie started with no storage flag is memory-only: restarting it
  wipes every dev document's content. Ask before restarting.
