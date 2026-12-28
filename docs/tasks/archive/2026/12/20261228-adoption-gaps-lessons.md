# Lessons: closing the adoption gaps

- **A module that lists `PrismaService` opens a connection pool.** Three new
  modules took the backend from 28 pools to 31, and the chat e2e suite failed
  with "too many clients already". Import `PrismaModule` instead.
- **Compare with the base before blaming the environment.** Those failures
  first looked like the known random 404s from port clashes. The base passed
  twice and the branch failed the same three tests each time, which settled it.
- **Pass on parallel branches separately, then together.** Each workstream was
  green alone; the pool count only broke once they were merged.
- **A contract for the seam pays off.** Fixing the `AuditService` signature and
  the migration numbers up front left two small conflicts between D and E.

## Self-review

- UI pass (`harden` and `clarify` on the audit log, accounts, sign-in and the
  font controls, plus keyboard-only and 393px): 12 findings, all fixed. The
  largest: the audit table keyed its columns on `sm:`, where this repo's
  sidebar already takes 256px, so the first column had no room on a tablet.
- Round 1: 3 blocking. Fixed: suspending a person left their webhooks sending
  (now turned off, and back on with the account), and the push filter had no
  test. Disputed: linking under `OIDC_TRUST_EMAIL` (off by default, and the
  documented meaning of the setting). Also fixed seven minor findings.
- Round 2: 6 blocking. Fixed: skipped conditional formats used up the range
  budget of the ones below them, and two accounts differing only in case had
  no test. Disputed: two docs findings said the OIDC code and `ff`/`fs` do not
  exist (they do), and the push test was added in round 1. Upheld against us:
  linking under `OIDC_TRUST_EMAIL`; kept as a design decision and put first
  under the PR's known limitations.
- **A passing count is not proof that the new test ran.** A type error kept
  the suspension suite from compiling, and a filtered run still printed
  "29 passed". Check that the file itself is listed as passed.
- Round 3: 2 blocking, both carried over. The conditional format one quotes
  code that round 2 replaced; `OIDC_TRUST_EMAIL` stays as decided. Stopped at
  the three-round bound.
- **Read the lockfile diff after adding a package.** pnpm also refreshed
  `deprecated` notes of seven unrelated lines, and the agent jobs' lockfile
  reader refuses a multi-line one. Only `verify:self` runs that check.
