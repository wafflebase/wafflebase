# App Store readiness — lessons

(none yet)

## Self-review log

- Round 1: 7 blocking. Fixed: bounded the push unregister that sign-out
  awaits; eviction test now fails on an inverted order; notification
  sentence/link shared from `@wafflebase/core`; workspace member list moved
  from a denylist (`omit`) to an allowlist select, since new User columns
  (`appleSub`, `appleRefreshToken`) leaked to co-members; Apple callback
  mints Secure cookies. Disputed: token claim without proof of possession
  (release builds hand the token only to servers that can push).
- A denylist select on User silently exposes every column added later:
  return other people's rows through an allowlist.
- Round 2 fixes: Apple callback success is a 303 like its refusals; the
  account-deletion lock test records call order inside the transaction;
  Apple revocation moved from `src/user` to `AccountController`.
- `pnpm backend lint:arch` passed while `src/user` imported `src/auth`:
  under the pinned `minimatch@3.1.4` override ESLint's `src/**/*.ts` glob
  matched only the 7 top-level files. Lint the `src` directory and let the
  config's `files` select; prove an arch rule with a probe import. The
  frontend `lint:arch` has the same glob and hides 51 problems.
- Round 2: 4 blocking. Fixed: 303 on every redirect answering Apple's
  form_post; the deletion lock test now proves order and SQL; `src/user` no
  longer imports `src/auth` (revocation moved to the auth controller), and
  `lint:arch` was repaired: its glob matched 7 of 449 files, so the layering
  rule had never run. Deferred to the PR as a reviewer question: proof of
  possession for push tokens (needs a silent-push round trip).
- Round 3 did not run: four lenses hit the account's usage limit (HTTP
  429) and the correctness lens re-raised the already-fixed 302 finding
  unverified. A round that did not run is not a clean round; re-run it
  after the limit refills.
