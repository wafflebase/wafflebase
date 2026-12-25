# Enforce the workspace chat setting on the server — lessons

- Chat already funnelled through two lookups, so the gate is two lines. The
  work was finding who borrows them without being chat: comment reports and
  the share extension's folder list use the same membership check.
- An error's shape decides what a client does. The CLI maps a bare 403 to
  `AUTH_ERROR`, and the listen skill reads that as "the bot was deleted", so
  the refusal needs its own code in the envelope the CLI forwards.
- The iOS share sheet loads channels and folders in one `try await`; a refusal
  on one hides both. Installed apps cannot be fixed, so the list is empty.
- The route sweep reads the app's router, so a new chat route fails the suite
  until it is listed and proven to refuse.

## Self-review

