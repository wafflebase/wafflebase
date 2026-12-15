# Reviewer sign-in — lessons

- A "login" that only refuses new sign-ins is not temporary: sessions,
  refresh tokens, connector tokens and API keys all outlive it. Put the
  expiry check on every path that accepts an identity, and keep it a string
  compare for everyone the feature does not concern.
- `LoginForm` rendered a `<form>` root; a real form inside it would nest
  forms. Check the parent element before adding a native form post.
- A default parameter swallows an explicit `undefined` in a test helper; use
  `null` as the "absent" sentinel.
- Self-review round 1: test-adequacy (no test for the explicit-null
  `emailVerifiedAt` branch) and blast-radius/security (a bot's API key is
  minted under the bot id, so review expiry never reached it). Fixed: test
  for both `emailVerifiedAt` paths; review accounts are refused API keys,
  bots and pairing codes (403), with `authProvider` now on the JWT user.
- Self-review round 2: share links and `wfs_` share tokens minted by a
  review account also outlived it; refused (403) like keys and bots.
  Disputed: case-sensitive `findOrCreateUser` vs the case-insensitive review
  lookup (review emails are on our own domain; the clash fails closed).
- Never `git checkout` the main checkout while a self-review round runs on it:
  the lenses read the working tree. Use a worktree for side work.
- Self-review round 3 (bound): template publish minted a share link through
  ShareLinkService directly, bypassing the controller check. Moved the
  refusal into ShareLinkService.create, the one place every link is minted.
  Gate a credential where it is created, not at each route that reaches it.
  The case-sensitivity dispute was upheld again; left for a human read.
