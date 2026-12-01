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
