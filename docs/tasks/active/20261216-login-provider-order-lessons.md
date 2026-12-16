# Login provider order — lessons

- A provider button gated only on the deployment (`/auth/providers.google`)
  is not enough: the app shells take over sign-in links per provider, so
  check `desktop.*` / `mobile.*` (or `isAppShell()`) before showing a
  provider that has no native mode.
- Impeccable polish (login-form): detector clean; one finding — a lone GitHub
  button (self-hosted default) read as secondary at ghost weight. Fixed: it
  stays primary when it is the only provider.
