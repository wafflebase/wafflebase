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
