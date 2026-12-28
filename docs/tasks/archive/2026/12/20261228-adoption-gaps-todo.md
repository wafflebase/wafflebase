# Close the adoption gaps: sheet names, XLSX formatting, sign-up, SSO, audit

One PR, built by five parallel workstreams in their own worktrees. Found by the
2026-12-28 audit of `main` at `6fec2e971`.

## Workstreams

- [x] **A. Sheet names in formulas.** `='My Sheet'!A1` reads empty (the grid is
  keyed by the unquoted name, the evaluator looks up the quoted one), and
  `=둘째!A1` is `#REF!` because `SHEET_NAME` is ASCII-only.
- [x] **B. XLSX formatting.** Conditional formatting and hyperlinks survive
  import and export.
- [x] **C. Fonts in sheets.** Font family and size become cell styles: model,
  renderer, toolbar, XLSX import and export.
- [x] **D. Sign-up limits, OIDC, account suspension.**
- [x] **E. Audit log.**
- [x] Integrate, emit D's events into E's log, exercise in the running app.
- [x] Self-review (three rounds), full verify, PR.

## Decisions

### Sign-up limits (D)

- `SIGNUP_MODE=open|invite` (default `open`) and `SIGNUP_ALLOWED_DOMAINS`
  (comma-separated). Setting either restricts sign-up. A restricted server
  creates an account only for a verified address in a listed domain, or for
  someone holding a live workspace invite.
- Only account *creation* is limited. Existing users always sign in.
- Domains match exactly; `example.com` does not admit `sub.example.com`.
- An unknown `SIGNUP_MODE` stops the boot: falling back to open would be silent.
- The check sits at the one place accounts are created, so every provider,
  present and future, passes it. A refusal is `/login?error=signup_restricted`.

### OIDC (D)

- One provider per server: `OIDC_ISSUER`, `OIDC_CLIENT_ID`,
  `OIDC_CLIENT_SECRET`, `OIDC_CALLBACK_URL`, optional `OIDC_PROVIDER_NAME`,
  `OIDC_SCOPES`. Authorization code flow with PKCE, `state` and `nonce`.
- **Identity is (issuer, subject)**, in a new `UserIdentity` table, never the
  email. Email links a first sign-in to an existing account only when the
  provider says it is verified, under the rule `findOrCreateUser` already has.
- Some providers (Entra ID) send no `email_verified`. `OIDC_TRUST_EMAIL=true`
  is the operator's explicit statement that the directory owns its addresses.
- SAML, SCIM and several providers at once stay out.

### Account suspension (D)

- `User.disabledAt`, set by a server admin. It ends sessions at once: sign-in,
  refresh, access tokens, API keys, OAuth grants and Yorkie access all refuse.
  Without it, a person removed from the directory keeps a 7-day session.
- Nothing is deleted, and it can be undone.

### Audit log (E)

- `AuditLog` rows hold plain ids and name snapshots, no foreign keys, so a
  record outlives what it describes.
- Written in the same transaction as the change where there is one.
- Workspace owners read it in Settings, filter it and export CSV. Server-wide
  events (no workspace) are for server admins.
- `AUDIT_LOG_RETENTION_DAYS`, default 365.
- No IP address or user agent: personal data nobody has asked for yet.
- Account deletion scrubs that person's name and email from the rows.
- First events: share links, API keys, invites, members and roles, document
  trash/delete/move, workspace settings, webhooks, sign-up, suspension.

### Shared contract between D and E

`AuditService.record(entry, tx?)`, `entry = { action, actorUserId,
workspaceId | null, targetType, targetId, targetName?, metadata? }`.
E builds it. D does not call it; integration added D's calls.
Migrations: D uses `20261229090000_*`, E uses `20261229100000_*`.

## Review

Checked in the running app against a fake OpenID provider: sign-in, the domain
limit and its message, an invite getting past the limit, suspension ending a
live session, restore, the owner's audit log (desktop and phone) and the
server log as CSV. Checked with openpyxl: conditional formats, links and
cross-sheet formulas after import and export.

Known limits:

- Password accounts cannot be linked to a provider account.
- OIDC is web only; the desktop and iOS apps and `wafflebase login` keep their
  own providers. No real provider (Entra ID, Okta, Google Workspace) was tried.
- Color scales and "equal to" rules are skipped on import and counted in the
  warning. No file was opened in Excel itself.
- Renaming a tab does not rewrite the formulas that name it.
- The server log is a CSV download; it has no page.
- Events a suspended person's webhooks missed are not sent when the account is
  restored; an owner can redeliver them one by one.
- `OIDC_TRUST_EMAIL` also links to existing accounts (see the design doc).
