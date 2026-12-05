# First-run onboarding — lessons

- `UserModule` cannot inject `DocumentService`: `DocumentModule` imports
  `AuthModule`, which imports `UserModule`. Post-sign-up work that touches
  documents goes through a small module that depends only on Prisma and the
  global `YorkieModule` (`SampleModule`).
- `app.module.ts` is the one file every new module would touch. Register new
  controllers in an existing module the track already owns
  (`AuthModule`, `DocumentModule`) so parallel tracks do not collide there.
- Identical edits on two branches merge cleanly in git. When two tracks need
  the same one-line contract (a field on a shared type, a tiny shared API
  file), give the exact text verbatim to both rather than inventing a
  dependency order.
- The sample document means a brand-new user's list is never empty, so an
  "empty state" alone would never reach them. The all-samples compact row is
  what makes §3 visible on day one.
- Gating a new-user experience by migration (`UPDATE … SET dismissed =
  now()` for existing rows) avoids a sign-up-time flag in another track's
  file.
- A module that lists another module's service as its own provider makes
  every new dependency of that service a boot failure there. Import the
  owning module instead; do not paper over it with `@Optional()`.
- Parallel tracks under heavy load make the pre-commit hook flaky on timing
  tests. Commit in a quieter window rather than skipping the hook.
