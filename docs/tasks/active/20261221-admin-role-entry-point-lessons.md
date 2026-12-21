# One admin role — lessons

- Removing an env var a production deployment sets is a coordinated
  change: record the devops step in the task, and make the server say so
  at boot instead of failing closed in silence.

## Self-review

- Round 1 (six lenses): no blocking findings; loop stopped. Fixed the
  minor ones in a follow-up: strict id match in `isAdminUser`, e2e env
  teardown no longer writes "undefined", 403 coverage on the mutating
  template routes, count queries tested with rows they must skip, a
  stale guard path in the gallery task doc, and tests for the 99+ cap
  and the summary invalidation. Deferred: uncapped counts vs the page's
  queue limit, and internal "moderator" naming (`removeAsModerator`,
  `moderatorIds`), which names the action, not a role.
- Impeccable polish (report only): nothing blocking. The menu counts
  went neutral so the avatar dot is the one syrup signal; the label
  truncates; the trigger's screen-reader hint moved after the email.
