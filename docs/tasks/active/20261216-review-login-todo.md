# Reviewer-only email + password sign-in

**Created**: 2026-12-16

Muse (Meta) reviews the remote MCP connector with pre-provisioned
username/password test users and no 2FA. Wafflebase signs in only through
GitHub, Google and Apple, whose new-device email challenges block a
reviewer. Add temporary, test-only reviewer accounts behind
`REVIEW_LOGIN_ACCOUNTS` (design: `docs/design/remote-mcp.md` § Reviewer
sign-in).

## Plan

- [x] `src/auth/review-login.ts`: parse `email=scrypt$salt$hash@YYYY-MM-DD`
      entries (cached per raw value, malformed / undated / >31 days ignored
      with a position-only warning), scrypt + `timingSafeEqual` verify with a
      dummy hash for unknown emails, `isActiveReviewAccount`,
      `reviewAccessAllowed`.
- [x] `GET /auth/providers` → `review`; `POST /auth/review/login`
      (404 unconfigured, 403 foreign `Origin`, 5/min, generic
      `review_login_failed` 303 keeping `returnTo`, `authProvider: 'review'`
      user with `emailVerifiedAt` null, refuse non-review owners).
- [x] `finishWebLogin` takes an explicit `returnPath`; OAuth path unchanged.
- [x] Expiry revokes: `JwtStrategy.validate`, `canHoldSession` (refresh,
      CLI/desktop redemption), `OAuthTokenService.verifyAccessToken`,
      `ApiKeyService.validateKey`.
- [x] `review-login:hash <email> [--days N]` (default 14, max 31).
- [x] Login page: secondary "Sign in with a review account" link, native
      form POST with hidden `returnTo`, `?review=1` expands, error message,
      "Accounts expire automatically" caption.
- [x] Specs: backend Jest (parsing, providers flag, login paths, each
      enforcement point), frontend Vitest.
- [x] Docs: backend README env + endpoint table + script; design doc section.

## Review

- Backend `tsc --noEmit` and the full Jest suite pass; frontend login-form
  tests and lint pass. Backend e2e not run (it wipes the dev DB).
- Not browser-verified against a backend with accounts configured; set
  `REVIEW_LOGIN_ACCOUNTS` locally and open `/login?review=1` to check the
  393px layout before shipping.
