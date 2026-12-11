# iOS mobile shell (Phase 1 spike + mobile sign-in)

Goal: build the Tauri desktop shell for iOS, and replace the loopback
sign-in (which iOS suspends in the background) with a custom-URL-scheme
callback guarded by the existing PKCE + nonce, for one PR.

## Plan

- [x] Spike: `tauri ios init`, gate desktop-only plugins (updater,
      single-instance, window-state), menu and multi-window under
      `cfg(desktop)`; `cargo check --target aarch64-apple-ios-sim` passes
- [x] Backend: `?mode=mobile` start that redirects the callback to
      `wafflebase://auth/callback` instead of the loopback; code redeems at
      `POST /auth/desktop/session`; `/auth/providers` advertises
      `mobile.github`; specs
- [x] Shell: mobile sign-in through `tauri-plugin-deep-link`, state/nonce
      checked, handoff page reused; tests
- [x] Design doc: `docs/design/desktop-app.md` mobile section (threat model:
      scheme hijack is answered by PKCE, RFC 8252 §7.1)
- [x] Review panel (security, correctness) → fixes
- [x] verify:fast, desktop test/lint, iOS target check; PR

## Review

Ran as one multi-agent workflow: iOS scaffold, backend `mode=mobile` and
the design doc in parallel, then the shell's mobile sign-in on top of the
scaffold; a security + correctness review panel; one fix pass; a gate run.

- Review found 4 issues, all applied. The one that mattered: a cross-site
  `mode=mobile` start still reached the consent page because
  `CliLoginConfirmMiddleware` never read `Sec-Fetch-Site`; mobile starts
  now get the guard's cross-site 400 instead. The design doc gained the
  client-impersonation case (RFC 8252 §8.6), and stopped claiming that
  simulator sign-in had been tested.
- Gates: desktop `cargo test` 109/109, clippy clean on host and
  `aarch64-apple-ios-sim`, backend auth jest 278/278, backend build,
  `pnpm verify:fast`.
- Simulator (iPhone 17 Pro, iOS 26.5): `ios:build:sim` builds and the app
  loads the server's `/login`. The first run laid the page out 1280pt wide
  past the screen: `build_window`'s desktop `inner_size` set the webview
  frame on iOS. Now desktop-only. `wafflebase://` is registered (iOS asks
  "Open in Wafflebase?").
- Simulator, driven with XcodeBuildMCP's bundled AXe (coordinate taps; the
  webview's content is not in the accessibility tree), against this branch's
  backend run locally with `WAFFLEBASE_MOBILE_SIGNIN=true`:
  - against wafflebase.io (no `mobile` field) the app says the server is too
    old for mobile sign-in;
  - locally, the app opens Safari and Safari shows the consent page, which
    is served only to `Sec-Fetch-Site: none`, so the opener start reports
    `none` as assumed; Continue reaches GitHub's sign-in;
  - a forged `wafflebase://auth/callback` during a pending sign-in brings
    the app forward and is ignored; the sign-in keeps waiting.
  - Fixed on the way: the `mobile.github: false` message still blamed https;
    it now names `WAFFLEBASE_MOBILE_SIGNIN=true`.
- Not verified: the last leg (GitHub credentials → scheme callback →
  handoff → signed in) needs a person to type the credentials.
- Safe area (fixed in this PR): the frontend sets `viewport-fit=cover` but
  padded no safe area, so the header sat under the status bar in the app.
  `#root` is now inset by `env(safe-area-inset-*)`, full-height layouts use
  `h-app`/`min-h-app` instead of `h-svh`, and edge-pinned sheets, the
  sidebar and dialogs step in by the inset. Every inset is 0 in desktop and
  portrait Safari, so the web renders as before. Checked in the simulator
  (iPhone 16 Plus, iOS 18.5): list, document, and sidebar sheet open.
- PR review (CodeRabbit, 4) and self-review (3 rounds, the bound) changed:
  iOS floor 16.4 and a missing-header mobile start refused; an iOS
  new-window script (wry's new-window hook is macOS-only) with node tests;
  mobile sign-in opt-in (`WAFFLEBASE_MOBILE_SIGNIN=true`); the mobile
  consent page shown only to a `Sec-Fetch-Site: none` start; an
  unconfirmed mobile request refused. A simulator probe measured the
  handoff `Origin` as `tauri://localhost`. Left to a human reviewer: the
  RFC 8252 §8.6 client-impersonation residual risk.
- Follow-ups: ASWebAuthenticationSession (Swift plugin), a way back to the
  server picker after a server loads, an opaque 1024px iOS icon, and the
  App Store review items listed in `docs/design/desktop-app.md` §11.
