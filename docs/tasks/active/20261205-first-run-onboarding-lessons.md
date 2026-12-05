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
- When a row makes CRDT content visible, write the content first and the
  row second. Row-first plus rollback cannot handle a write that hangs past
  a timeout or fails after it landed.
- A page reached by a link must not do anything on load with content other
  people can edit, even when it only writes to the visitor's own space.
- When adding a field like `systemKind` that changes how a message renders,
  grep every place that names an author (`author?.username ?? …`), not just
  the main log.
- `packages/frontend` has no Prettier config, and `npx prettier --write` there
  picks up a config from a parent directory and rewrites whole files. Format
  only new files there, with `--no-config`.
- Use CSS breakpoints (`md:hidden`) instead of `useIsMobile` for show/hide.
  jsdom has no `matchMedia`, so the hook breaks unrelated component tests.
