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
