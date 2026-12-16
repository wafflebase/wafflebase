# Login provider order: Google, Apple, GitHub

**Created**: 2026-12-16

Google sign-in is about to be configured in production. The login page lists
GitHub first as the one filled button, which reads as a developer tool to the
office-suite audience, most of whom hold a Google account.

## Plan

- [x] `login-form.tsx`: buttons and the "Use your … account" list in the
      order Google, Apple, GitHub, all `ghost` (equal weight; Apple's
      guidelines want its button as prominent as any other).
- [x] Hide Google inside app shells (`isAppShell()`): the desktop and iOS
      shells intercept only `/auth/github` and `/auth/apple`, and
      `/auth/providers` reports no `desktop.google` / `mobile.google`, so a
      Google link there would sign in the system browser, not the app.
- [x] Tests: order + equal styling, shell hides Google, updated provider text.
- [x] Docs: `self-hosting/sign-in.md`, `start/getting-started.md`.
- [x] `pnpm verify:fast`; checked the page in light and dark, desktop and 393px.

## Review

- The self-hosting screenshot `sign-in-providers.png` still shows the old
  GitHub-first layout; recapture it after Google is on in production.
