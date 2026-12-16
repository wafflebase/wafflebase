# Login provider order — lessons

- A provider button gated only on the deployment (`/auth/providers.google`)
  is not enough: the app shells take over sign-in links per provider, so
  check `desktop.*` / `mobile.*` (or `isAppShell()`) before showing a
  provider that has no native mode.
- Impeccable polish (login-form): detector clean; one finding — a lone GitHub
  button (self-hosted default) read as secondary at ghost weight. Fixed: it
  stays primary when it is the only provider.
- Panel round 1 (6 lenses): no blocking. Fixed minors: design docs
  (desktop-app, ios-app-store, frontend) recorded the old Google-in-shell
  behaviour and GitHub-first order; tests now assert the primary class and
  cover the desktop marker. Kept `isAppShell()` over reading
  `desktop`/`mobile.google`: no shell has a Google path, so the answer is
  the shell's, not the deployment's.
