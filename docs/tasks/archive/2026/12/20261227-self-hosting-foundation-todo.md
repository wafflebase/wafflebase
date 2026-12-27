# Self-hosting: foundation, Compose, Helm

Design: [self-hosting.md](../../../../design/self-hosting.md). All three steps
ship in one PR.

**Done when:** the backend boots with no GitHub variables, the configured
administrator signs in with a password, an invited person creates an account
and joins, and a `VITE_SAME_ORIGIN` build takes its addresses from
`/config.js`. Existing installs behave as before.

- [x] GitHub sign-in is optional (strategy, guards, `/auth/providers`, cookies)
- [x] `LocalCredential` model and migration
- [x] Administrator created at boot; login; invite sign-up; reset command
- [x] Login page: password form, invite sign-up form, en + ko
- [x] `VITE_SAME_ORIGIN` build and `/config.js`
- [x] Env vars documented (backend README, self-hosting docs)
- [x] `pnpm verify:fast`, backend lint, real run with two accounts
- [x] Shared start script (`src/selfhost/`)
- [x] Web image and `docker/selfhost/`: one command, generated secrets
- [x] Helm chart: bundled databases by default, external by value
- [x] Ids, clipboard and hashing work over plain http
- [x] CI installs the Compose stack and signs in; the chart is linted
- [x] Operator docs for both; false claims in PRODUCT.md and deploy.md fixed
- [x] Checked by hand: Compose (two browsers, upload, restart) and minikube
- [x] `/self-review`, PR

## Review

**Compose**, from empty volumes: `smoke.mjs` passes (sign-in, invite, edit,
90 MB upload, `down` and `up`, rate limit). In Chromium, the administrator
signs in by keyboard, an invited person joins, both edit one document, a
spreadsheet reloads at its own address, and a share link opens signed out.

**Helm**, on minikube: the same browser check passes. `helm upgrade` keeps the
Secret, and both edits survive every pod being replaced.

Not checked: a real certificate from Let's Encrypt, an ingress controller,
external databases, amd64, Safari and Firefox, and the publish workflow.

Before the first release with this:

- The Docker Hub repository `yorkieteam/wafflebase-web` must exist and be
  public. The workflow publishes both images or neither.
- The guides name v0.8.0, and `charts/wafflebase/Chart.yaml` pins it as
  `appVersion`. Nothing bumps either at release time.

Known limits: a person who was invited can invite others, there is no
change-password page, and the desktop app, the iOS app and `wafflebase login`
cannot use local accounts.
