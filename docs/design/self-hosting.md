---
title: self-hosting
target-version: 0.7.4
---

# Self-Hosting

## Summary

One command starts a complete Wafflebase: `docker compose up -d` on a single
machine, or `helm install` on Kubernetes. Neither needs an OAuth app. Both run
the same images behind the same routes on **one public origin**.

Until now the published image held the backend only, the frontend had its
server addresses compiled in, the backend did not start without a GitHub OAuth
client, and the only compose file was for development.

### Goals

- A fresh machine reaches a signed-in editor with one command and no accounts
  at a third party.
- Two people can edit one document together, and it is still there after every
  container restarts.
- Per-document access control is on by default, not a manual step.
- Compose and Helm share images, routes and environment variables, so a fix to
  one is a fix to both.
- wafflebase.io and existing installs keep working unchanged.

### Non-Goals

- Open registration. An account comes from the operator or from an invite link.
- Password reset by email. There is no mail sender; the operator runs a command.
- Local sign-in from the desktop app, the iOS app or `wafflebase login`. The
  CLI works with an API key.
- High availability of the bundled databases. The Helm chart bundles them for
  a first run and takes external ones for production.

## Proposal Details

### Topology

```text
browser ──> web (static app + reverse proxy, one origin)
             ├─ /backend/*                  ─> backend (prefix stripped)
             ├─ /.well-known/*              ─> backend (discovery documents)
             ├─ /yorkie.v1.YorkieService/*  ─> yorkie
             └─ everything else             ─> the app, index.html fallback

backend ─> PostgreSQL, S3-compatible storage, yorkie
yorkie  ─> MongoDB, backend (auth and event webhooks)
before the backend starts: a one-shot container migrates the database
```

- **Why `/backend`.** The app and the API both own `/documents`,
  `/datasources`, `/oauth/*` and `/s/*` (a spreadsheet in the app, a share link
  in the API), so they cannot share a root. The proxy strips the prefix.
- **No API route at the root.** `PUBLIC_API_URL` is `<origin>/backend`, so
  every absolute URL the backend writes (images, share previews, webhooks, the
  MCP server and its OAuth issuer) already carries the prefix. Discovery
  documents are the exception: RFC 8414 and RFC 9728 put them at the root with
  the prefix as a suffix, and the proxy maps those back.
- **Why MongoDB.** Yorkie without it keeps documents in memory and loses them
  on restart.

### Images and the contract both packages follow

| Image | Contents | Port |
|---|---|---|
| `yorkieteam/wafflebase` | Backend, as before | 3000 |
| `yorkieteam/wafflebase-web` | Caddy, the same-origin app, the docs at `/docs` | 8080 |

The web image serves plain http on `:8080` by default and runs as a non-root
user. Its environment:

| Variable | Default | Meaning |
|---|---|---|
| `SITE_ADDRESS` | `:8080` | Caddy site address. A domain name turns on automatic https |
| `BACKEND_UPSTREAM` | `backend:3000` | Where API routes go |
| `YORKIE_UPSTREAM` | `yorkie:8080` | Where Yorkie RPCs go |
| `TRUSTED_PROXIES` | none | Address ranges whose `X-Forwarded-*` headers are believed |

Only `YorkieService` is proxied. Yorkie's `AdminService` is never reachable
from the public origin.

The backend runs `node dist/selfhost/start.js` instead of `dist/main`. It signs
in to Yorkie as its administrator, points the project's auth and event webhooks
at this backend, reads the project's secret key, and starts the app in the same
process. Yorkie invents that key on its first start, so no installer can know
it in advance; reading it at each start needs no shared volume and no
Kubernetes API access. It takes `YORKIE_RPC_ADDR`, `YORKIE_ADMIN_USER`
(`admin`), `YORKIE_ADMIN_PASSWORD` and `YORKIE_WEBHOOK_BASE_URL`, the backend's
address as Yorkie reaches it. Migrations run first, in their own container from
the same image: `npx prisma@6.6.0 migrate deploy`.

Each package generates its other secrets once and must keep them: new ones
would lock the backend out of its own databases. `install.sh` writes missing
values to `.env`. The chart generates them on the first install, reads them
back from the cluster (`lookup`) on every upgrade, and marks its Secret
`helm.sh/resource-policy: keep`. A tool that renders without cluster access,
such as Argo CD, cannot read them back, so it needs `existingSecret`.

The proxy removes `Cookie` on the way to Yorkie. On one origin the browser
sends the session cookie there too, and Yorkie authenticates with its own token.

Backend variables both packages set: `DATABASE_URL`, `JWT_SECRET`,
`FRONTEND_URL` (the public origin), `PUBLIC_API_URL` (`<origin>/backend`),
`BACKEND_TRUST_PROXY`, `LOCAL_LOGIN_ENABLED`, `LOCAL_ADMIN_EMAIL`,
`LOCAL_ADMIN_PASSWORD`, and all five `FILE_STORAGE_*` and `IMAGE_STORAGE_*`
values: with `NODE_ENV=production` the backend does not start without a storage
region.

### Frontend addresses

A build with `VITE_SAME_ORIGIN=true` reads its addresses when the page loads.
The build replaces `import.meta.env.VITE_BACKEND_API_URL`,
`VITE_YORKIE_RPC_ADDR` and `VITE_YORKIE_PUBLIC_KEY` with fields of
`window.__WAFFLEBASE_CONFIG__`, which a script served at the site root
(`packages/frontend/same-origin/config.js`) sets before any module runs.
The default file derives everything from `location.origin`, so one image serves
any domain. An operator who runs Yorkie elsewhere mounts a different
`config.js`. No call site changes, and a build without the flag is unaffected.

### Sign-in without OAuth

`LOCAL_LOGIN_ENABLED=true` turns on email and password accounts.

- **First administrator.** `LOCAL_ADMIN_EMAIL` and `LOCAL_ADMIN_PASSWORD`
  create one account at boot when nobody holds that address. There is no
  "first visitor becomes admin" page, so an exposed fresh install cannot be
  claimed. Changing the variable later does not change the password.
- **Everyone else** signs up from a workspace invite link.
  `POST /auth/local/signup` requires a live invite token; without one there is
  no registration route. It then returns to `/invite/<token>`, where joining is
  the same deliberate click as today.
- **Storage.** `LocalCredential` holds a salted scrypt hash, one row per user,
  deleted with the user. It is a separate table so that no `User` query can
  return a hash.
- **Accounts never merge.** Nobody proves they own the address, so
  `emailVerifiedAt` stays null and `findOrCreateUser` refuses to merge a later
  OAuth sign-in into the account. Local sign-in accepts only users whose
  `authProvider` is `local`.
- **Forms.** Native posts, as for the reviewer sign-in: checked against the
  frontend's `Origin`, rate limited, answered with a `303`. A wrong password
  and an unknown address give the same answer in the same time.
- **Lost password.** `node dist/auth/reset-local-password.js <email>` prints a
  new one.

GitHub sign-in becomes optional like Google and Apple: with no client ID and
secret its strategy is not registered, its routes answer 404 and
`GET /auth/providers` reports `github: false`.

With GitHub absent there is no `GITHUB_CALLBACK_URL` to say whether the site is
https, so session cookies follow the scheme of `FRONTEND_URL`. Such an install
could not boot before, so no existing one changes. `COOKIE_SECURE` still wins.

### Delivery

1. **Foundation:** optional GitHub, local accounts, the same-origin build.
2. **Compose:** the `web` image, `docker/selfhost/`, generated secrets, docs,
   and a CI job that installs it and signs in.
3. **Helm:** a chart with bundled databases on by default and external ones by
   value, checked in minikube.

### Alternatives considered

| Choice | Rejected because |
|---|---|
| Separate origins for app, API and Yorkie | Three hostnames and certificates; the main cost of today's guide |
| Serve the app from the backend | The path clash above, and every backend deploy would ship the app |
| Rewrite URLs in the built files at container start | Breaks a read-only root filesystem and changes hashed files |
| One administrator only | Teammates would still need an OAuth app |
| A setup job that writes the Yorkie key for the backend | A shared volume in Compose, a role that may write Secrets in Kubernetes |
| Open registration | Needs mail verification and abuse handling |

### Risks and Mitigation

- **Plain http on a LAN address.** Browsers withhold `crypto.randomUUID`,
  `crypto.subtle` and the async clipboard outside https and localhost. Without
  a fallback before this change: slide element ids (`slides/src/model/element.ts`), shared
  documents (`shared-document.tsx`), PPTX comment import, conditional-format
  and motion ids, thumbnails, and menu copy and paste. An id helper in
  `core` and clipboard fallbacks cover these; the guides still ask for https.
- **Invites are reusable links**, and a new account owns a workspace it can
  invite others to. A leaked link therefore lets its holder create accounts
  until it expires or is revoked. This matches what an invite already grants.
- **Password guessing.** Per-IP limits need the real client address, so both
  packages set `BACKEND_TRUST_PROXY`.
- **Sessions outlive a reset.** JWTs are stateless: a reset stops new sign-ins,
  not sessions already issued. Rotating `JWT_SECRET` ends them all.
