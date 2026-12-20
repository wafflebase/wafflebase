# Template listing move — lessons

- A denormalized foreign key with ON DELETE CASCADE is a second owner of the
  row. Either keep it in step on every write that moves the source of truth,
  or do not cascade through it.

## Self-review

- Round 1: blocked on test-adequacy (mock passed `prisma` as `tx`, so
  "inside the transaction" was unproven; no real-DB test) and security
  (re-pointing comment ContentReports on move lets an author move a reported
  document to their own workspace and delete it). Fixed the mock with a
  distinct `tx` client (mutation-checked: 3 tests fail with the sync outside
  the transaction), added an e2e test, dropped ContentReport and deferred it.
- An e2e subagent ran the DB suite once without `DATABASE_URL`;
  `setIntegrationEnvDefaults()` fell back to the dev database and
  `clearDatabase` emptied it (no backup). Rule: every e2e run, and every
  prompt that asks an agent for one, names a scratch `DATABASE_URL`
  explicitly — never rely on the default.
- Round 2: clean on all six lenses; loop stopped.
