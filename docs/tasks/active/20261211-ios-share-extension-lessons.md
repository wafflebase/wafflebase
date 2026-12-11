# iOS Share Extension — lessons

- The app's session is httpOnly cookies inside WKWebView; any out-of-process
  surface (extension, widget) needs its own scoped credential.
- Parallel agents that decode each other's JSON need one integrator pass:
  Swift decoded `user.id` as `String` while the backend sent a number.
- Self-review round 1 (6 blocking): fixed orphaned documents (pre-check via
  `assertCanPost`, cleanup on failure), memory (disk-spooled uploads),
  stale Keychain item (re-mint once per run), backend pinning (same-site
  rule), Change server not revoking. Disputed XSS-via-`mintToken`: the
  cookie-session endpoint and workspace API-key minting already give a page
  script the same capability.
- Self-review round 2 (4 blocking; the XSS rebuttal was overturned in our
  favor): gated the mint bridge to `isIosShell()`, minted on every
  signed-in full page load (sign-in always ends in one, so a missed
  sign-out or account switch cannot leave a stale item), and added
  `GET`/`DELETE /auth/share-tokens` with row cleanup on mint.
- Expose a credential-minting global only on the platform that calls it;
  "nothing else calls it" is not a gate.
