# Wafflebase Backend

NestJS API server for Wafflebase. Handles GitHub OAuth authentication, JWT session management, and document CRUD operations.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Framework | NestJS 11, TypeScript |
| Database | PostgreSQL, Prisma 6.6 |
| Auth | Passport.js (GitHub OAuth2 + JWT) |
| HTTP | Express, cookie-parser |

## Getting Started

### Environment Variables

Create a `.env` file in this package:

```env
FRONTEND_URL=http://localhost:5173
DATABASE_URL=postgresql://wafflebase:wafflebase@localhost:5432/wafflebase
CHAT_LISTEN_DATABASE_URL=               # Optional. The connection chat's
                                        # LISTEN/NOTIFY listener uses; unset
                                        # falls back to DATABASE_URL. Point it
                                        # at Postgres directly when
                                        # DATABASE_URL goes through a
                                        # transaction-mode pooler (PgBouncer),
                                        # which silently drops LISTEN — a
                                        # probe on every connect logs a
                                        # warning when it does not round-trip.
JWT_SECRET=your_jwt_secret
JWT_REFRESH_SECRET=your_refresh_secret   # Optional, defaults to JWT_SECRET
JWT_ACCESS_EXPIRES_IN=1h                # Optional
JWT_REFRESH_EXPIRES_IN=7d               # Optional
JWT_ACCESS_COOKIE_MAX_AGE_MS=3600000    # Optional
JWT_REFRESH_COOKIE_MAX_AGE_MS=604800000 # Optional
LOCAL_LOGIN_ENABLED=                    # Optional. `true` turns on email and
                                        # password accounts, for an install
                                        # with no OAuth app. New accounts need
                                        # a workspace invite link.
LOCAL_ADMIN_EMAIL=                      # First account, created at boot when
LOCAL_ADMIN_PASSWORD=                   # nobody has the address (10+
                                        # characters). Later changes do not
                                        # reset it: run
                                        # dist/auth/reset-local-password.js
GITHUB_CLIENT_ID=your_github_client_id  # Optional with its secret; without
                                        # both, GitHub sign-in is off
GITHUB_CLIENT_SECRET=your_github_client_secret
GITHUB_CALLBACK_URL=http://localhost:3000/auth/github/callback
GITHUB_AUTHORIZATION_URL=                # Optional. Unset → public github.com.
GITHUB_TOKEN_URL=                        # Set all four to a GitHub Enterprise
GITHUB_USER_PROFILE_URL=                 # instance to log in against it, e.g.
GITHUB_USER_EMAIL_URL=                   #   https://<host>/login/oauth/authorize
                                        #   https://<host>/login/oauth/access_token
                                        #   https://<host>/api/v3/user
                                        #   https://<host>/api/v3/user/emails
                                        # The email URL is separate: with the
                                        # user:email scope passport-github2
                                        # otherwise fetches emails from
                                        # api.github.com and a GHE token fails
                                        # there with "Bad credentials".
GOOGLE_CLIENT_ID=                        # Optional. Set all three to offer
GOOGLE_CLIENT_SECRET=                    # "Continue with Google" beside the
GOOGLE_CALLBACK_URL=                     # GitHub button, e.g.
                                        #   http://localhost:3000/auth/google/callback
                                        # Unlike GitHub's, the callback URL is
                                        # required: Google's authorization
                                        # endpoint has no fallback to the URL
                                        # registered on the OAuth client and
                                        # answers redirect_uri_mismatch without
                                        # one. With any of the three unset the
                                        # strategy is never registered,
                                        # /auth/google answers 404, and
                                        # GET /auth/providers reports
                                        # `google: false` so the login page
                                        # shows no Google button — a deployment
                                        # that wants GitHub only needs to
                                        # change nothing. A *partially*
                                        # configured install logs one warning
                                        # at boot naming what is missing.
APPLE_SIGNIN_CLIENT_ID=                  # Optional. Set all five to offer
APPLE_SIGNIN_TEAM_ID=                    # "Continue with Apple": the Services
APPLE_SIGNIN_KEY_ID=                     # ID, the Apple team id, the Sign in
APPLE_SIGNIN_PRIVATE_KEY=                # with Apple key's id and its .p8 PEM
APPLE_SIGNIN_CALLBACK_URL=               # text (`\n` escapes are accepted),
                                        # and the return URL registered on the
                                        # Services ID, e.g.
                                        #   https://api.example.com/auth/apple/callback
                                        # It must be https (Apple requires it,
                                        # and the flow's state cookie is
                                        # SameSite=None, which needs Secure).
                                        # Unset, /auth/apple answers 404 and
                                        # GET /auth/providers reports
                                        # `apple: false`; a partial or http
                                        # setup logs one warning at boot.
                                        # Each Apple sign-in keeps Apple's
                                        # refresh token, encrypted under
                                        # WAFFLEBASE_SECRETS_ENCRYPTION_KEY
                                        # (or DATASOURCE_ENCRYPTION_KEY), so
                                        # DELETE /users/me can revoke it at
                                        # Apple as App Review requires. With
                                        # neither key set nothing is kept and
                                        # deletion cannot revoke.
OIDC_ISSUER=                            # Optional. Set the four to offer
OIDC_CLIENT_ID=                         # sign-in through your own OpenID
OIDC_CLIENT_SECRET=                     # Connect provider. The issuer is
OIDC_CALLBACK_URL=                      # https (http on loopback only) and
                                        # exactly what the provider reports;
                                        # the callback is e.g.
                                        #   http://localhost:3000/auth/oidc/callback
                                        # It is contacted on the first login,
                                        # not at boot. Unset, /auth/oidc
                                        # answers 404; a partial setup logs
                                        # one warning.
OIDC_PROVIDER_NAME=                     # Optional. Button label, "Continue
                                        # with <name>" (default SSO)
OIDC_SCOPES=                            # Optional. Default `openid email
                                        # profile`; `openid` is always sent
OIDC_TRUST_EMAIL=                       # Optional. `true` accepts an address
                                        # the provider sends without
                                        # `email_verified` (Entra ID). Only
                                        # for a directory whose admins assign
                                        # the addresses
SIGNUP_MODE=                            # Optional. `open` (default), or
                                        # `invite`: a new account needs a live
                                        # workspace invite. Anything else
                                        # stops the boot
SIGNUP_ALLOWED_DOMAINS=                 # Optional. Comma-separated, exact:
                                        # new accounts need a verified address
                                        # here, or an invite. Existing users
                                        # sign in whatever these two say
REVIEW_LOGIN_ACCOUNTS=                  # Optional. Temporary email + password
                                        # test users for an app-directory
                                        # review (Muse), `;`-separated:
                                        #   email=scrypt$<salt>$<hash>@YYYY-MM-DD
                                        # from `review-login:hash` (below).
                                        # Each entry is live through the end
                                        # of its UTC date; one with no date,
                                        # a bad date, or a date more than 31
                                        # days out is ignored with a warning.
                                        # Unset (or all expired), the form is
                                        # hidden, POST /auth/review/login
                                        # answers 404, and every review
                                        # user's sessions, connector tokens
                                        # and API keys stop working at once.
                                        # Users are created with
                                        # authProvider `review`, unverified
                                        # email, never merged with a real
                                        # account. Single-quote it in a shell.
COOKIE_SECURE=                          # Optional. Whether session and login
                                        # cookies carry `Secure` (and so the
                                        # `__Host-` prefix). Unset — the normal
                                        # case — derives it from
                                        # GITHUB_CALLBACK_URL's scheme, since
                                        # that is where GitHub redirects the
                                        # login and so is this server's public
                                        # scheme. GOOGLE_CALLBACK_URL is NOT
                                        # read here, in either direction: this
                                        # answer also decides whether
                                        # `wafflebase login` is offered and
                                        # whether the insecure-origin warning
                                        # fires, and it says nothing about the
                                        # origin GitHub reaches when
                                        # GITHUB_CALLBACK_URL is unset. An
                                        # https install that sets only the
                                        # Google URL says so with
                                        # COOKIE_SECURE=true. With
                                        # GITHUB_CALLBACK_URL unset it falls
                                        # back to
                                        # NODE_ENV=production. Set it to `true`
                                        # only when TLS terminates at an edge
                                        # and the callback URL is `http://`
                                        # anyway, which would otherwise
                                        # downgrade the session cookie.
                                        # `NODE_ENV=production` with a
                                        # non-loopback `http://` callback URL
                                        # logs a warning for that reason.
WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=      # Optional. The literal `false` —
                                        # trimmed, case-insensitive — stops
                                        # `POST /auth/desktop/session`
                                        # accepting `http://tauri.localhost`,
                                        # the origin the desktop app's webview
                                        # has on Windows. Unlike
                                        # `tauri://localhost`, that one is a
                                        # name an ordinary browser can reach
                                        # (Chrome and Firefox resolve
                                        # `.localhost` to loopback, and
                                        # `tauri.localhost` is also a real DNS
                                        # name), so a local listener on port
                                        # 80 — or a resolver that answers for
                                        # it — can POST somebody else's login
                                        # code with an `Origin` the allowlist
                                        # trusts. Anything else, unset
                                        # included, keeps it accepted, since
                                        # dropping it costs the Windows app
                                        # its in-webview sign-in. macOS and
                                        # Linux are unaffected either way.
WAFFLEBASE_MOBILE_SIGNIN=               # Optional. Only the literal `true` —
                                        # trimmed, case-insensitive — turns on
                                        # sign-in from the iOS app
                                        # (`GET /auth/github?mode=mobile`);
                                        # unset or anything else leaves it off.
                                        # Its code returns on the `wafflebase`
                                        # URL scheme, which any app on the
                                        # device can claim, and such an app can
                                        # start its own login and redeem the
                                        # code with a forged `Origin` (client
                                        # impersonation, RFC 8252 §8.6). The
                                        # App Store app is out, but a
                                        # deployment carries that risk only
                                        # when its operator opts in for users
                                        # who run it. Off, `GET /auth/providers`
                                        # reports `mobile: { github: false }`,
                                        # a mobile start answers 400, and
                                        # `POST /auth/desktop/session` refuses
                                        # mobile codes. Needs the CLI login's
                                        # https gate as well.
PORT=3000
LOG_LEVEL=info                          # Optional, Pino level
BACKEND_TRUST_PROXY=0                   # Optional, set to 1 behind a proxy
BACKEND_JSON_BODY_LIMIT=25mb            # Optional, body-parser limit
FILE_STORAGE_PREFIX=                    # Optional, object-key prefix for the
                                        # file bucket. Set it to namespace
                                        # wafflebase's objects inside a bucket
                                        # shared with another app; empty
                                        # (default) keeps keys at the root.
                                        # Surrounding "/" are trimmed. Fixed
                                        # for the deployment's lifetime —
                                        # changing it after uploads orphans
                                        # the objects already stored.
IMAGE_STORAGE_PREFIX=                   # Optional, the same for the image
                                        # bucket. Composes outside the
                                        # per-workspace key prefix.
DATASOURCE_ENCRYPTION_KEY=              # Required for datasource/lakehouse
                                        # credentials: 64 hex characters
WAFFLEBASE_SECRETS_ENCRYPTION_KEY=      # Optional, 64 hex characters. Encrypts
                                        # webhook signing secrets at rest.
                                        # Unset falls back to
                                        # DATASOURCE_ENCRYPTION_KEY; with
                                        # neither, creating a webhook answers
                                        # 503 and the boot log says why.
                                        # Changing the key in effect after
                                        # webhooks exist makes their secrets
                                        # unreadable: delete and re-create them.
WAFFLEBASE_WEBHOOKS_ENABLED=            # Optional. The literal `true` turns on
                                        # workspace webhooks (emission, the
                                        # delivery worker, the management
                                        # routes). Anything else is off: no
                                        # event rows, no outbound requests,
                                        # and every webhook route but the list
                                        # answers 404.
AUDIT_LOG_RETENTION_DAYS=               # Optional, default 365. Days an audit
                                        # log row is kept before the hourly
                                        # purge deletes it. A whole number from
                                        # 1 to 36500; anything else stops the
                                        # boot.
FORMS_MATERIALIZER_ENABLED=             # Optional. `false` stops this replica's
                                        # forms materializer, which writes
                                        # accepted form responses into their
                                        # linked sheet tab every 3 s.
                                        # Submissions keep queueing in the
                                        # inbox meanwhile. It is always off
                                        # under NODE_ENV=test.
WAFFLEBASE_WEBHOOK_ALLOWED_CIDRS=       # Optional, comma-separated exact CIDRs
                                        # (`10.0.4.0/24,fd00::/8`) the SSRF
                                        # guard lets through although they are
                                        # private — an n8n on the same network.
                                        # An entry that does not parse is
                                        # dropped, never widened.
WAFFLEBASE_WEBHOOK_ALLOW_HTTP=          # Optional. The literal `true` permits
                                        # `http://` endpoints; anything else
                                        # keeps https only.
WAFFLEBASE_WEBHOOK_QUIET_MS=60000       # Optional. `document.content_updated`
                                        # is sent once a document has been
                                        # quiet this long…
WAFFLEBASE_WEBHOOK_MAX_WAIT_MS=300000   # …or at most this long after the
                                        # first edit of the window.
WAFFLEBASE_CHAT_UNFURL_ENABLED=         # Optional. The literal `true` turns on
                                        # chat link previews: the server
                                        # fetches the Open Graph card of up to
                                        # 3 external links per message and
                                        # re-hosts its image. Anything else is
                                        # off: no rows, no outbound requests,
                                        # and messages carry no previews.
WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP=      # Optional. The literal `true` previews
                                        # `http://` pages too; anything else
                                        # keeps https only.
LAKEHOUSE_ALLOWED_ENDPOINTS=            # Optional comma-separated exact HTTP(S)
                                        # origins for custom S3/Azure/GCS-interop
                                        # endpoints and Iceberg REST catalogs
LAKEHOUSE_QUERY_TIMEOUT_MS=30000         # Optional, 100..300000
LAKEHOUSE_DUCKDB_MEMORY_LIMIT=512MB      # Optional, integer KB/MB/GB
LAKEHOUSE_DUCKDB_THREADS=2               # Optional, 1..32
LAKEHOUSE_DUCKDB_POOL_SIZE=2             # Optional, 1..8; operations remain
                                        # globally serialized for secret safety
LAKEHOUSE_DUCKDB_MAX_PENDING=64          # Optional, 1..1000
LAKEHOUSE_ALLOW_LOCAL_PATHS=false        # Optional, trusted-admin feature
LAKEHOUSE_LOCAL_ROOT=                    # Required when local paths are enabled
YORKIE_RPC_ADDR=http://localhost:8080   # Optional, Yorkie RPC/admin endpoint
YORKIE_PUBLIC_KEY=                      # Optional, project public key (SDK)
YORKIE_SECRET_KEY=                      # Optional, project secret key; enables
                                        # "currently editing" presence on
                                        # the documents list. Omit and the
                                        # list still works without avatars.
                                        # Also the HMAC key for the Yorkie
                                        # event + auth webhook signature guard.
                                        # Needs Yorkie 0.7.29+; older servers
                                        # seen here (0.7.27) sent no signature.
YORKIE_WEBHOOK_SIGNING_KEY=             # Optional, the project's
                                        # `webhookSigningKey`. Set it when your
                                        # Yorkie has one (seen on 0.7.34): that
                                        # version signs webhooks with it, not
                                        # with the secret key.
YORKIE_TOKEN_EXPIRES_IN=10m             # Optional, lifetime of the short-lived
                                        # Yorkie auth-webhook token minted by
                                        # GET /auth/yorkie-token.
YORKIE_AUTH_WEBHOOK_ENFORCE=            # Optional. Unset (the default) =
                                        # enforce per-document access at the
                                        # Yorkie auth webhook. The word
                                        # `false` — trimmed and matched
                                        # case-insensitively, so `FALSE`
                                        # counts — and nothing else selects
                                        # shadow mode: log the access decision
                                        # but never deny. A typo in any other
                                        # direction therefore enforces rather
                                        # than opening the door.
PUBLIC_API_URL=                         # Optional, this backend's public base
                                        # URL (e.g. https://api.example.com).
                                        # The OAuth issuer, the endpoints in
                                        # /.well-known metadata and the MCP
                                        # resource (`${PUBLIC_API_URL}/mcp`)
                                        # derive from it; clients compare them
                                        # byte for byte, so set it in
                                        # production. Unset falls back to
                                        # WAFFLEBASE_API_ORIGIN, then the
                                        # origin of GITHUB_CALLBACK_URL, then
                                        # http://localhost:$PORT.
PUBLIC_SHARE_URL=                       # Optional, a host of its own for share
                                        # links (e.g. https://share.example.com)
                                        # pointed at this backend. On that host
                                        # `/<token>` and `/<token>/image` are
                                        # answered as `/s/...`; other paths
                                        # reach the API as usual (an alias, not
                                        # a boundary). Cards use it for
                                        # og:url/og:image. Pair with the
                                        # frontend's VITE_SHARE_LINK_URL.
PDF_FONT_DIR=                           # Optional, the directory with the Noto
                                        # KR fonts that server-side PDF export
                                        # and form filling lay text out with.
                                        # Set in the image. Unset falls back to
                                        # packages/backend/.pdf-fonts; see
                                        # "PDF export: fonts are bundled".
MUSE_DOMAIN_CHALLENGES=                 # Optional, comma-separated Muse (Meta)
                                        # host-ownership challenge tokens.
                                        # GET /.well-known/muse-challenge/<token>
                                        # answers `muse-challenge=<token>` only
                                        # for listed tokens (404 otherwise).
OPENAI_APPS_CHALLENGE=                  # Optional, the ChatGPT plugin portal's
                                        # domain token. GET /.well-known/
                                        # openai-apps-challenge answers it as
                                        # plain text (404 while unset).
WAFFLEBASE_API_ORIGIN=                  # Optional, this deployment's own public
                                        # API origin (scheme + host + port).
                                        # Read only while PUBLIC_API_URL is
                                        # unset.
                                        # Used to decide whether an absolute
                                        # image URL stored inside a document is
                                        # first-party before re-hosting it
                                        # across a workspace boundary — the
                                        # string comes out of the CRDT, where
                                        # any collaborator can write
                                        # https://attacker.example/api/v1/...
                                        # Unset falls back to the origin of
                                        # GITHUB_CALLBACK_URL; with neither
                                        # set, only root-relative references
                                        # are re-hosted, which is the safe
                                        # direction but silently does nothing
                                        # on a deployment whose frontend was
                                        # built with VITE_BACKEND_API_URL.
WAFFLEBASE_ADMIN_IDS=                   # Comma-separated user ids of the
                                        # deployment's admins: they decide
                                        # public template submissions
                                        # (/admin/templates), work the
                                        # content report queue
                                        # (/admin/reports), get a bell + push
                                        # for each, and see an Admin group in
                                        # the account menu. Unset or empty
                                        # means nobody: the public template
                                        # gallery stays shut and every report
                                        # logs an error. Anything that is not
                                        # a positive integer is dropped, so a
                                        # typo cannot grant admin to user 0.
                                        # Replaces WAFFLEBASE_TEMPLATE_
                                        # REVIEWER_IDS and WAFFLEBASE_
                                        # MODERATOR_IDS, which are no longer
                                        # read; the server logs at boot if
                                        # either is still set.
WAFFLEBASE_KAFKA_ADDRESSES=             # Optional, comma-separated Kafka
                                        # broker addresses for the view-event
                                        # analytics producer. Unset disables
                                        # analytics ingestion.
WAFFLEBASE_KAFKA_TOPIC=                 # Optional, Kafka topic for view
                                        # events. Unset disables analytics
                                        # ingestion.
SENTRY_DSN=                             # Optional. Unset — the default —
                                        # means `Sentry.init` is never called
                                        # (`src/instrument.ts`): no handlers
                                        # installed, no network egress, no
                                        # behavior change. Set it to your own
                                        # project's DSN to report unhandled
                                        # exceptions and request traces.
                                        # Nothing here is specific to
                                        # wafflebase's own Sentry org, and no
                                        # DSN is baked in as a default — a
                                        # self-host must not report its users'
                                        # errors to somebody else.
SENTRY_ENVIRONMENT=                     # Optional, the `environment` tag on
                                        # every event. Defaults to NODE_ENV.
                                        # An EMPTY value counts as unset: that
                                        # is how "unset" actually arrives from
                                        # a k8s `value: ""` or a bare `=` line.
SENTRY_RELEASE=                         # Optional, the `release` tag. Defaults
                                        # to this package's own version, which
                                        # is kept in lockstep with the root
                                        # package.json the frontend bakes in —
                                        # so with both unset the two halves
                                        # still report the SAME release and one
                                        # deploy's events line up. Override
                                        # only if your build stamps something
                                        # else. Empty counts as unset.
SENTRY_TRACES_SAMPLE_RATE=0.1           # Optional, 0..1. Anything outside that
                                        # range, or unparseable, falls back to
                                        # 0.1 rather than to 1.0 — a typo must
                                        # not become "sample everything".
                                        # Only read when SENTRY_DSN is set.
WAFFLEBASE_STARROCKS_DSN=               # Optional, StarRocks DSN
                                        # (`user:pass@tcp(host:port)/db`) for
                                        # the analytics warehouse query path.
                                        # Unset disables the document
                                        # analytics dashboard (returns
                                        # `enabled: false`).
WAFFLEBASE_DEMO_RESET_TARGETS=          # Optional, comma-separated
                                        # `<shareToken>:<revisionId>` pairs
                                        # for the homepage demo documents
                                        # (tokens = the frontend's
                                        # VITE_DEMO_*_SHARED_TOKEN values).
                                        # Editor tokens are write
                                        # credentials: set this from a
                                        # secret, not a committed manifest.
                                        # Once a day each is restored to that
                                        # revision so visitor edits do not
                                        # pile up. Unset arms no timer.
                                        # Pinned by id, never by label:
                                        # CreateRevision is not gated by the
                                        # auth webhook, so any editor-link
                                        # visitor can name a revision
                                        # anything. A token with no
                                        # `:<revisionId>` is not reset; at
                                        # boot its newest revisions labelled
                                        # WAFFLEBASE_DEMO_RESET_LABEL are
                                        # logged with their ids, to pin one.
WAFFLEBASE_DEMO_RESET_LABEL=demo-golden # Optional, the label that boot-time
                                        # candidate listing filters on. Name
                                        # it with the history panel's "Name
                                        # current version".
WAFFLEBASE_DEMO_RESET_HOUR_UTC=15       # Optional, 0..23. 15 = 00:00 KST.
                                        # Anything else falls back to 15.
WAFFLEBASE_DEMO_COPY_TOKENS=            # Optional, comma-separated share
                                        # tokens that `POST /demo/copy` may
                                        # copy ("Copy to my workspace" on the
                                        # homepage demo), in addition to every
                                        # WAFFLEBASE_DEMO_RESET_TARGETS token.
                                        # Any other token answers 404, so a
                                        # share link is not copyable unless
                                        # listed here or reset daily.
APNS_KEY_ID=                            # Optional. Set the first three to push
APNS_TEAM_ID=                           # notifications to the iOS app over
APNS_PRIVATE_KEY=                       # APNs (token auth): the key's id, the
                                        # Apple team id, and the `.p8` file's
                                        # PEM text (literal `\n`s are accepted
                                        # for one-line env files). With any
                                        # unset, nothing is pushed — the boot
                                        # log says so once, as a warning when
                                        # only some are set or the key does
                                        # not parse — and the in-app bell is
                                        # unaffected. Devices still register.
APNS_TOPIC=                             # Optional, the iOS bundle ID pushes
                                        # are addressed to. Default
                                        # `io.wafflebase.app`.
```

`GITHUB_CALLBACK_URL`'s scheme is read as the deployment's public scheme: it
decides whether the login cookies are `Secure` (and so `__Host-`-prefixed), and
with it whether `wafflebase login` is available at all. CLI sign-in answers
`400 Command-line sign-in requires an https server` unless it can see that its
consent cookie is trustworthy — an `https://` callback URL (or
`COOKIE_SECURE=true`), or a loopback one. A plain-http non-loopback callback
URL is the case it refuses, because anything on such an origin can plant that
cookie. Serve over https (or keep it on `localhost`) to use it.

Configuring **no** callback URL at all is not that case. `isSecureCookie()`
(`src/auth/oauth-state.ts`) resolves the scheme in three steps —
`COOKIE_SECURE`, then the callback URL's scheme, then, with neither set,
`NODE_ENV === 'production'` — so an install with no callback URL and no
`COOKIE_SECURE` reads as https, mints its cookies `Secure`/`__Host-`, and
`cliLoginAvailable()` (`src/auth/github-auth.guard.ts`) *allows* CLI sign-in.
That is the shipped image's default, since the `Dockerfile` sets
`NODE_ENV=production`; outside production the same install refuses. Both cases
are asserted in `src/auth/github-auth.guard.spec.ts`. Allowing it is deliberate
rather than an oversight: if the origin turns out to be cleartext the browser
discards a `Secure` `__Host-` cookie on arrival, so the consent gate fails
closed — the login cannot complete — rather than open. The operational
consequence is that whether `wafflebase login` is offered tells you nothing
about your deployment's real scheme; set `GITHUB_CALLBACK_URL` to the https URL
your users actually reach and the question does not arise.

### Lakehouse: DuckDB extensions are bundled into the image

The lakehouse connector needs four DuckDB extensions (`httpfs`, `iceberg`,
`delta`, `azure`, plus `avro` which `iceberg` pulls in). The production image
downloads them **at build time** into `LAKEHOUSE_DUCKDB_EXTENSION_DIR`
(`/app/.duckdb-extensions`) for the platform it will run on, so a deployment
needs no egress to `extensions.duckdb.org`:

- `verify-backend-image` in CI builds the image for amd64 and arm64 and runs
  `packages/backend/test/smoke-duckdb-runtime.cjs` inside it with
  `--network none`. That is the real assertion — an image that lost the
  bundling step fails there rather than on a deployment's first read.
- The build step also `LOAD`s each extension, so a platform whose binary is
  missing (the reason the image is glibc-based: DuckDB publishes no `delta`
  build for `linux_arm64_musl`) fails the build instead of production.
- Cost: roughly 170 MB of extension binaries, most of it `delta` (73 MB) and
  `iceberg` (44 MB).

Outside the image — a developer machine, or an image built without that step —
`LAKEHOUSE_DUCKDB_EXTENSION_DIR` is unset, DuckDB falls back to `~/.duckdb`,
and the service downloads any extension whose `LOAD` fails. Loading is always
tried first, so nothing hits the network when the binaries are already there.

### PDF export: fonts are bundled into the image

`docs_export_pdf` and form filling lay documents out in a worker thread
(`src/docs-render/`) that has no network, so the fonts are on disk. The image
build runs `scripts/bundle-pdf-fonts.cjs`, which downloads four Noto KR files
(25 MB, SIL OFL 1.1) by tagged URL and checks each SHA-256. On a developer's
machine, run it once:

```bash
pnpm --filter @wafflebase/backend fonts:pdf   # into packages/backend/.pdf-fonts
```

Without the files both answer `503` with code `PDF_FONTS_MISSING`.
`test/smoke-docs-render.cjs` fills and exports a form through the built worker.

### Yorkie auth webhook (per-document access control)

`POST /internal/yorkie/auth` enforces per-document read/write access at the
Yorkie layer (design: [`docs/design/yorkie-auth-webhook.md`](../../docs/design/yorkie-auth-webhook.md)).
It is HMAC-verified with `YORKIE_SECRET_KEY` (same guard as the event webhook)
and reads the caller's identity from a backend-minted token supplied by the
frontend via `authTokenInjector`. Register it on the Yorkie project (auth
webhook is a per-project setting, not a server flag):

```bash
yorkie login --rpc-addr localhost:8080          # once, as the project admin
yorkie project update <project> \
  --auth-webhook-url http://host.docker.internal:3000/internal/yorkie/auth \
  --auth-webhook-method-add AttachDocument \
  --auth-webhook-method-add PushPull \
  --auth-webhook-method-add Watch \
  --auth-webhook-method-add DetachDocument \
  --auth-webhook-method-add Broadcast \
  --auth-webhook-method-add RemoveDocument \
  --auth-webhook-method-add ListRevisions \
  --auth-webhook-method-add GetRevision \
  --auth-webhook-method-add RestoreRevision
```

`AttachDocument` is safe to register but is authorized as a **read**: Yorkie
sends it with verb `rw` unconditionally — even for a fresh local document with
no local changes — so honoring that verb would refuse a share-link viewer their
very first attach and break every viewer link on the deployment.
`READ_GATED_METHODS` in `yorkie-auth.controller.ts` therefore ignores attach's
verb, and `PushPull`, whose verb does reflect the change pack, stays the write
gate. The residual is a write smuggled inside the attach's own change pack by a
hand-rolled client; see
[`docs/design/yorkie-auth-webhook.md`](../../docs/design/yorkie-auth-webhook.md)
§ Risks.

**Do not add `CreateRevision`.** Yorkie calls the webhook for it with
`attributes: null` — no document key, no verb — for every caller, and
`decide()` fails closed on a document-scoped method with no attributes. So
registering it denies `CreateRevision` to *everyone*, the document's owner
included, and "Name current version" stops working. Leaving it unregistered
leaves it ungated: any attached client can create a revision. That is a
nuisance rather than a destructive hole, and closing it needs an upstream fix
(see [`docs/design/revision-history.md`](../../docs/design/revision-history.md) §6).
The other three revision methods do receive real attributes and are authorized
correctly. `test/revision-history.e2e-spec.ts` exercises that against a real
server, but its `refuses a read-only client` case is currently `it.skip` —
it provisions a scratch Yorkie project through the `yorkie` **admin CLI**,
which CI does not install (only the `yorkieteam/yorkie` server container is
available there), so unskipping it would error out rather than fail an
assertion. It has been run by hand; see the comment above the test. What CI
guards today is the *decision logic*, in
`src/document/yorkie-auth.controller.spec.ts` — not the end-to-end denial
against a live Yorkie server. Re-run the skipped case locally with the admin
CLI on `PATH` before trusting the registration on a deployment.

`ListRevisions` and `GetRevision` are a deliberate exception to the plain
verb check. Yorkie sends them with verb `r`, which a share-link **viewer**
passes; but `getRevision` returns a full snapshot of every past state,
including content deleted before the link was shared. So
`REVISION_READ_METHODS` in `yorkie-auth.controller.ts` requires the same
editor-or-member authority a write does for those two. Workspace members and
share-link *editors* keep their history; only viewers lose it, matching Google
Docs and the panel's own client-side gating. An ordinary `r` (`PushPull`,
`Watch`) is untouched — a viewer can still read the document itself.

Registering the methods is the whole switch: with `YORKIE_AUTH_WEBHOOK_ENFORCE`
unset the backend enforces the decision it computes. If you want to watch first,
opt into shadow mode with `YORKIE_AUTH_WEBHOOK_ENFORCE=false` (logs the decision
it *would* make), confirm no false denials, then **unset it again**. Unregister
the methods (`--auth-webhook-method-rm ALL`) to disable. Shadow mode allows
every request regardless of the computed decision, so a deployment left in it is
not protected — an anonymous viewer share link can still list, read, and restore
a document's revision history.

The same holds for ordinary **writes**, and it is the more important half: this
webhook is the only place a share-link `viewer` is refused one, and a viewer
holds what it takes to skip us — their share token mints a Yorkie token at
`GET /auth/yorkie-token`, and the project's public key ships in every visitor's
bundle, so a bare SDK client attaches and writes. The read-only mounts the
editors use on share routes bound *this app's* write paths, not anybody else's;
treat a viewer link on a shadow-mode deployment as write-capable. The
controller says which posture it is in at boot — `yorkie auth webhook:
enforcing per-document access`, or a `SHADOW mode … per-document access is NOT
enforced` warning — so check the log rather than the absence of denials.

### Development

```bash
# From the monorepo root:
pnpm install
docker compose up -d              # Start PostgreSQL + Yorkie

# Run database migrations:
pnpm backend migrate

# Build the workspace packages the backend loads at runtime (Node resolves
# them to their built dist, not to source; re-run after pulling changes to
# packages/core or an engine, or `nest start` fails with "Cannot find module"):
pnpm core build && pnpm --filter @wafflebase/docs build && pnpm sheets build && pnpm slides build && pnpm --filter @wafflebase/board build

# Start dev server:
pnpm dev                          # Starts frontend (:5173) + backend (:3000)

# Or run the backend only:
pnpm backend start:dev

# Seed the App Store demo workspace (local stack only; see
# docs/design/app-store-screenshots.md):
pnpm backend seed:appstore-demo
```

### Build

```bash
pnpm backend build
```

### Testing

```bash
pnpm backend test                 # Unit tests (Jest)
pnpm backend test:e2e             # E2E + DB-backed integration tests
pnpm verify:integration           # Root integration lane (forced DB-backed)
pnpm verify:integration:docker    # One-command local postgres + integration
```

`test:e2e` includes database-backed tests for datasource/share-link services.
Set `RUN_DB_INTEGRATION_TESTS=true` and provide a reachable `DATABASE_URL`
before running it.

It covers both DB-backed service integration and authenticated HTTP integration
through JWT guards/controllers for core datasource/share-link/document flows.

`RUN_LAKEHOUSE_INTEGRATION_TESTS=true` enables the lakehouse connector-parity
suite (`test/lakehouse-parity.e2e-spec.ts`): real DuckDB against MinIO S3,
GCS-interop (HMAC through MinIO), Azurite Azure (set
`LAKEHOUSE_AZURITE_ENDPOINT`, e.g. `http://127.0.0.1:10000/devstoreaccount1`),
and the local filesystem. `docker compose up -d minio azurite` provides both
emulators; see `test/fixtures/lakehouse/README.md` for the fixture contract
and the opt-in real-cloud smoke.

`MEDIA_STORE_TEST_BUCKET=<a new bucket name>` enables
`test/document-media-store.e2e-spec.ts`: the media routes against MinIO, without
a database. It makes the bucket and removes it.

A separate gate `RUN_YORKIE_INTEGRATION_TESTS=true` enables tests that
attach to a running Yorkie server (e.g.,
`packages/backend/test/docs-tree-attached.e2e-spec.ts` and
`packages/backend/test/docs-cli-roundtrip.e2e-spec.ts`). These require
both Postgres **and** Yorkie running. Local opt-in:

```bash
docker compose up -d   # PostgreSQL + Yorkie
RUN_DB_INTEGRATION_TESTS=true \
  RUN_YORKIE_INTEGRATION_TESTS=true \
  pnpm --filter @wafflebase/backend test:e2e
```

CI parity: the `verify-integration` job in `.github/workflows/ci.yml`
runs Postgres as a service and launches the `yorkieteam/yorkie`
container as a background step, with both gates set, so the
Yorkie-attached suites run on every PR.

If the database schema is not up-to-date, apply migrations first:

```bash
pnpm --filter @wafflebase/backend exec prisma migrate deploy
```

## API Endpoints

### Authentication (`/auth`)

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `GET` | `/auth/github` | - | Initiate GitHub OAuth flow (mints the OAuth `state`; `?mode=cli`, `?mode=desktop` and `?mode=mobile` are gated on a confirmation click; `mobile` answers `400` unless `WAFFLEBASE_MOBILE_SIGNIN=true`, takes `nonce` and `challenge` but no `port`, `400`s without both, and `400`s a start whose `Sec-Fetch-Site` is not `none` or `same-origin` instead of showing it the page) |
| `GET` | `/auth/github/callback` | - | OAuth callback; requires a matching `state`, sets access/refresh cookies, redirects to frontend |
| `GET` | `/auth/google` | - | Initiate Google OAuth flow (browser only — no `?mode=cli`). `404` unless `GOOGLE_*` is configured |
| `GET` | `/auth/google/callback` | - | OAuth callback; same browser `state` check as GitHub's, then session cookies |
| `GET` | `/auth/apple` | - | Initiate Sign in with Apple (`response_mode=form_post`; mints the `state`, a `nonce` derived from the same secret, and the `SameSite=None` Apple state cookie). `?mode=desktop` and `?mode=mobile` take the same parameters, consent page and gates as GitHub's; `?mode=cli` answers `400`. `404` unless `APPLE_SIGNIN_*` is configured with an https callback |
| `POST` | `/auth/apple/callback` | - | Apple's `form_post` return: requires a `state` matching the Apple state cookie, redeems `code` with an ES256 client secret, verifies the ID token (Apple's keys, `iss`, `aud`, `exp`, `nonce`), resolves the user by Apple `sub` then verified email, then session cookies (browser) or a PKCE-bound code to the loopback port or `wafflebase://auth/callback` (native) |
| `GET` | `/auth/oidc` | - | Initiate OpenID Connect sign-in (browser only; code flow with PKCE, `state`, `nonce`). `404` unless `OIDC_*` is configured; an unreachable provider redirects to `/login?error=oidc_unavailable` |
| `GET` | `/auth/oidc/callback` | - | Requires a `state` matching the OIDC state cookie, redeems the code, validates the ID token, resolves the user by (issuer, subject) then verified email, then session cookies. Refusals redirect to `/login?error=<code>` |
| `GET` | `/auth/providers` | - | `{ github, google, apple, oidc: { name } \| null, desktop: { github, google, apple, windowsOrigin }, mobile: { github, apple }, review, local }` — which sign-in buttons the login page should offer, which the desktop and iOS apps can run (`mobile.*` is `false` unless `WAFFLEBASE_MOBILE_SIGNIN=true`), whether the Windows app's handoff origin is still accepted, and whether an unexpired `REVIEW_LOGIN_ACCOUNTS` entry exists |
| `POST` | `/auth/local/login` | Frontend `Origin` | Form or JSON `email`, `password`, optional `returnTo` → session cookies + `303` to the frontend; any failure `303`s to `/login?error=local_login_failed`. `404` unless `LOCAL_LOGIN_ENABLED=true`, `403` from any other origin, 10/min per IP |
| `POST` | `/auth/local/signup` | Frontend `Origin` + live invite | Form or JSON `inviteToken`, `name`, `email`, `password` → creates a local account, session cookies + `303` to `/invite/<token>`. Same gates and limit as `/auth/local/login` |
| `POST` | `/auth/review/login` | Frontend `Origin` | Form or JSON `email`, `password`, optional `returnTo` → session cookies + `303` to the frontend; any failure `303`s to `/login?error=review_login_failed&review=1` (keeping `returnTo`). `404` with no live `REVIEW_LOGIN_ACCOUNTS` entry, `403` from any origin but `FRONTEND_URL`'s, 5/min per IP |
| `POST` | `/auth/desktop/session` | Desktop `Origin` | Form `code`, `verifier` from a `?mode=desktop` or `?mode=mobile` login (`mobile` only while `WAFFLEBASE_MOBILE_SIGNIN=true`) → session cookies + `303 FRONTEND_URL`; `403` from any origin but `tauri://localhost` and `http://tauri.localhost` (the latter droppable with `WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=false`) |
| `GET` | `/auth/me` | JWT | Get current authenticated user, including `locale` (`"en"` \| `"ko"` \| `null`), the UI language saved from Settings |
| `POST` | `/auth/refresh` | Refresh cookie | Rotate access/refresh cookies |
| `POST` | `/auth/logout` | - | Clear session cookies |

### Account (`/users/me`)

JWT only (an API key cannot reach these). A JWT whose user no longer exists
is refused on every route, which is what ends a deleted account's sessions.

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `GET` | `/users/me/deletion` | JWT | `{ deleteWorkspaces, leaveWorkspaces, blockingWorkspaces }` (each `{ id, name, slug }`): what deleting the account would do right now |
| `PUT` | `/users/me/locale` | JWT | Body `{ locale }`: `"en"`, `"ko"`, or `null` to clear it (English) → `204`; `400` on anything else. `GET /auth/me` returns it, and pushes are written in it (English when null) |
| `DELETE` | `/users/me` | JWT | Body `{ confirmation }` = the account's email (case-insensitive). Deletes the account → `204` with session cookies expired. `400` on a wrong confirmation; `409` with `blockingWorkspaces` while a workspace the user solely owns has other people in it. Workspaces with no other person are deleted with their documents; the rest are left as on a member removal. Documents, folders and chat messages they wrote stay unattributed; share links, template listings and data sources pass to the workspace's earliest remaining owner |

### Documents (`/documents`)

All document endpoints require JWT authentication.

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/documents` | List documents across the user's workspaces (each row carries `canManage`) |
| `GET` | `/documents/:id` | Get document by ID (workspace member) |
| `POST` | `/documents` | Create a new document (`{ title }`) |
| `PATCH` | `/documents/:id` | Rename (any member) or move (`{ workspaceId }`, manager only) |
| `POST` | `/documents/:id/copy` | Duplicate a document into the same workspace + folder as `<title> (copy)` (any member — copying never touches the source) |
| `DELETE` | `/documents/:id` | Move to the trash (manager: workspace owner or author); `?permanent=true` deletes a trashed document for good, blob included (`404` while it is live) |
| `POST` | `/documents/delete` | Bulk trash (`{ ids }`), or bulk permanent delete of trashed ids (`{ ids, permanent: true }`); manager of every id |
| `POST` | `/documents/:id/restore` | Restore a trashed document (manager); `404` if it is not in the trash |
| `GET` | `/workspaces/:wid/documents/recent` | The workspace's most recently modified live documents across every folder, list row shape (member); `?limit=` 1–24, default 6. Feeds the list's Recents row |
| `GET` | `/workspaces/:wid/trash` | Trashed documents of a workspace, most recent first (member); rows carry `canManage` + `deletedAt` |
| `PUT` | `/documents/:id/thumbnail` | Replace the document's preview (any member): multipart `sm` (≤64 KB) and `lg` (≤512 KB) image files (`image/webp`/`png`/`jpeg`, bytes must match) and a `hash` text field (base64 ThumbHash, ≤64 chars). Deletes the replaced blobs; never advances `updatedAt`. Returns `{ thumbnailVersion, thumbnailHash }` |
| `GET` | `/documents/:id/media/:fileId` | A video or sound the deck plays; same access as `/documents/:id/file`. `Content-Type` pinned by the id's extension, `Range` supported; `404` for any other type and for a blob that is a document of its own |
| `GET` | `/documents/:id/field-list` | Where the answers of an official form go, for filling it in the editor; same access as `/documents/:id/file`. Returns `{ fieldList }`, `null` for a document that is no form; `500` when the stored list is not valid |
| `GET` | `/documents/:id/thumbnail` | `?size=sm\|lg&v=<thumbnailVersion>`; same access as `/documents/:id/file` (member JWT or `?token=` share link). `Cache-Control: private, max-age=31536000, immutable`; `404` when there is none |
| `PUT` | `/documents/:id/share-card` | Replace the document's share card, the 1200×630 `og:image` for its share links (any member; thumbnail throttle): multipart `card` (`image/png`/`jpeg`, bytes must match, ≤400 KB) and a `key` text field (1–64 chars of `A-Za-z0-9_-`, the client's key for what the card shows). Deletes the replaced blob; never advances `updatedAt`. Returns `{ shareCardKey }` |

**Previews.** Every document the API returns (lists, search results, single
documents, and the create/copy/update/trash/restore responses, `/api/v1`
included) carries `thumbnailVersion` (ISO time of the last preview
upload, used as the cache-busting `v`; `null` = no preview) and
`thumbnailHash` (base64 ThumbHash placeholder). Clients render and upload the
renditions; a copy duplicates them, and a permanent delete or a workspace
delete removes them. They also carry `shareCardKey` (the `key` of the last
share card upload; `null` = no card). A copy gets no share card; a permanent
delete or a workspace delete removes it. The internal blob ids are never
returned.
Design: [`docs/design/document-thumbnails.md`](../../docs/design/document-thumbnails.md).

**Trash.** Deleting a document moves it to the trash (`Document.deletedAt`)
rather than destroying it, and a trashed document is invisible everywhere a live
one is visible — every list, `GET /documents/:id`, share-link resolution, the
Yorkie auth webhook (denied), templates, copy, file serving and all of
`/api/v1` answer as if it did not exist (`404`). Share links and template
listings survive and come back on restore; the blob is kept until the
permanent delete. There is **no automatic purge** yet. Design:
[`docs/design/document-trash.md`](../../docs/design/document-trash.md).

### PDF export (`/exports/pdf/:token`)

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/api/v1/workspaces/:wid/documents/:did/exports/pdf` | `write` scope, `doc` documents, 20/min per user. Renders the document and answers `{ url, expiresAt, pages, expectedPages, missingRequired, missingOneOf?, personOnly, problems }`. `503` with `code` (`RENDERER_BUSY` + `Retry-After`, `RENDER_TIMEOUT`, `RENDER_FAILED`, `PDF_FONTS_MISSING`) |
| `GET` | `/exports/pdf/:token` | No sign-in, 30/min per address. The PDF of the document as it is now, 5 times within 15 minutes, while the link's maker may still read it. A link that does not work is always the same `404`; a busy renderer is `503` and costs no use; a PDF that fails is `500` and costs one. `HEAD` renders nothing |

Only the token's SHA-256 is stored, and no PDF is. See
[`docs/design/docs/docs-fillable-forms.md`](../../docs/design/docs/docs-fillable-forms.md).

### Share link previews (`/s/:token`)

The URL the Share dialog copies, so pasting it into Slack, Facebook, X or
KakaoTalk unfurls into a card. No auth; global throttle bucket.

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/s/:token` | A browser `User-Agent` gets `302` to `FRONTEND_URL/shared/:token` with no lookup. A preview crawler, or any UA not starting with `Mozilla/`, gets a `200` HTML page with Open Graph / Twitter tags: the document title, type and `/s/:token/image` for a live link; a generic Wafflebase card of the same shape for an unknown, revoked, expired or trashed one. `Cache-Control: no-store`, `Vary: User-Agent` |
| `GET` | `/s/:token/image` | While the link is live, the document's share card (PNG or JPEG), else its `lg` thumbnail (`Cache-Control: private, max-age=300`); `302` to `FRONTEND_URL/og-image.png` when the link is dead or the document has neither |

`og:image` is `/s/:token/image?v=c<shareCardAt>` when the document has a share
card, `?v=t<thumbnailAt>` when it has only a thumbnail, else
`FRONTEND_URL/og-image.png`. `og:url` and `og:image` use
`PUBLIC_API_URL` / `WAFFLEBASE_API_ORIGIN` / `GITHUB_CALLBACK_URL` when one is
set; with none, `og:url` is the SPA link and `og:image` the fallback (never the
request's `Host`). With `PUBLIC_SHARE_URL` the same two routes are also served
at that host's root (`/<token>`, `/<token>/image`) and the card uses it.
Design:
[`docs/design/share-link-previews.md`](../../docs/design/share-link-previews.md).

### Folders (`/workspaces/:workspaceId/folders`)

All folder endpoints require JWT authentication. Folders are workspace-scoped and
purely organizational — they do not affect document access.

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `POST` | `/workspaces/:wid/folders` | JWT (member) | Create a folder (`{ name, parentId? }`) |
| `GET` | `/workspaces/:wid/folders` | JWT (member) | List all folders in the workspace (flat; `parentId` builds the tree) |
| `PATCH` | `/folders/:id` | JWT | Rename (`{ name }`, any member) or move (`{ parentId }`, manager only; cycle-checked). `{ workspaceId, parentId? }` moves the folder and everything in it to another workspace; the caller must manage all of it |
| `DELETE` | `/folders/:id` | JWT (manager) | Delete folder; descendant folders are removed and their documents return to the workspace root (never deleted) |

Documents gain folder support: `GET /workspaces/:wid/documents?folderId=` filters
to a folder (omitted = workspace root); document create and `PATCH /documents/:id`
accept `folderId` (`null` = move to root, manager-gated like the workspace move).

### Demo copy (`/demo/copy`)

"Copy to my workspace" on the homepage's live demo
(design: [`docs/design/onboarding.md`](../../docs/design/onboarding.md)).

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `POST` | `/demo/copy` | JWT (member of the destination, throttled per user) | Copy a demo document (`{ token, workspaceId }`) to the workspace root |

Only tokens in `WAFFLEBASE_DEMO_RESET_TARGETS` or `WAFFLEBASE_DEMO_COPY_TOKENS`
are copyable; anything else is `404`, so copying stays a property of the
homepage demos rather than of every share link. The source is read through the
live-only share-link lookup, and the copy is the same cross-workspace
`DocumentCopyService` path as `POST /templates/:id/use` (images re-hosted,
named after the source).

### Templates (`/templates`)

Publishing a document as a template and starting a new document from one
(design: [`docs/design/template-gallery.md`](../../docs/design/template-gallery.md)).

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `POST` | `/documents/:id/template` | JWT (manager) | Publish or re-publish as a template |
| `GET` | `/documents/:id/template` | JWT | The document's listing, or `null` |
| `PATCH` | `/templates/:id` | JWT (manager) | Edit listing metadata |
| `DELETE` | `/templates/:id` | JWT (manager) | Unpublish; revokes the preview link |
| `GET` | `/templates/:id` | Optional JWT | Listing metadata + preview token |
| `POST` | `/templates/:id/use` | JWT (member of the destination) | Start a new document from the template |
| `POST` | `/templates/:id/submit` | JWT (manager) | Ask for the public tier (`{ acceptLicense: true }`) |
| `POST` | `/templates/:id/review` | JWT + reviewer allowlist | `approve` / `reject` / `takedown` |
| `GET` | `/admin/templates/review` | JWT + reviewer allowlist | Pending submissions, with preview tokens |
| `POST` | `/templates/:id/report` | JWT (throttled per user) | Flag a listing for a reviewer |
| `GET` | `/admin/templates/reports` | JWT + reviewer allowlist | Open reports |
| `POST` | `/admin/templates/reports/:reportId` | JWT + reviewer allowlist | Close a report (`dismissed` / `actioned`) |

A template is **not** a `Document.type` — that column routes which editor opens
a document, so the listing is a sidecar row and publishing is an upsert on its
unique `documentId`. Publishing is gated at the `isDocumentManager` tier at
every visibility tier, the same bar as minting an editor share link and for the
same reason: it hands the content to an audience workspace membership no longer
bounds. It mints a non-expiring `viewer` `ShareLink`, which is what lets an
anonymous visitor preview the template through the existing `/shared/:token`
machinery; revoking that link from the Share dialog degrades the listing to a
card without a live preview rather than breaking it.

`POST /templates/:id/use` is the one route where a document crosses a workspace
boundary, so authorization inverts: **read** authority comes from the listing's
visibility (`public` and listed, `workspace` and the caller is a member, or
`unlisted` and the caller holds the id), **write** authority from
`assertMember` on the *destination*. It runs `DocumentCopyService` with a
destination, so every document type is covered by the same engine "Make a copy"
uses; the new document is authored by whoever used the template and is named
after it (`uniqueTitle`, not `copyTitle` — a document started from a "Weekly
Report" template is a weekly report, not a copy of one).

A tier the caller may not see answers `404`, not `403`: whether a workspace has
published a template is itself workspace information.

#### Review (the public tier)

`visibility: 'public'` has exactly **one** writer: the approve arm of
`POST /templates/:id/review`. Publish and update refuse a *transition into* it
permanently — not "until Phase 3", but as the design — so a publisher asks
through `POST /templates/:id/submit`, which moves `status` to `pending` and
leaves `visibility` alone. That separation is what makes submitting observable
to nobody: an unlisted link already handed out keeps resolving, and a workspace
listing does not silently widen while a reviewer looks at it.

`status` is therefore a review state, not an audience: `listed` / `pending` /
`rejected` / `removed`. A **rejection** says the submission missed the
gallery's bar and leaves the listing working at the tier it already had; a
**takedown** (`removed`) says the content may not be served at all, so it
refuses every non-manager read and revokes the preview share link. `removed` is
terminal: it refuses resubmission, republishing, editing **and unpublishing** —
the last because deleting the row would make the next publish a `create`, which
mints a fresh anonymous preview link to the content that was removed, so
unpublish → publish would otherwise reverse a takedown. Reading stays open to
the listing's manager, who has to be able to see the decision: a listing carries
`submittedAt` / `reviewedAt` / `reviewNote` back to its manager (and to the
reviewer queue) and to nobody else.

Both review routes are gated by `AdminGuard`, stacked after `JwtAuthGuard`,
reading a comma-separated allowlist from `WAFFLEBASE_ADMIN_IDS`. **An unset or empty value means nobody**, so
a deployment that configures nothing has no review pipeline and the gallery
stays shut. `GET /admin/templates/review` is the one collection here that
returns `previewToken`s: a reviewer belongs to neither the publisher's
workspace nor the document, so nothing else would let them see what they are
deciding.

**The tier is open**, with two runtime preconditions checked at both `submit`
and `approve` — a setting can change between a submission and its decision:

- `WAFFLEBASE_ADMIN_IDS` must name somebody. No admins means no review
  pipeline.
- `YORKIE_AUTH_WEBHOOK_ENFORCE` must be the literal `true`. Unless the webhook
  actually refuses them, the preview token a public card hands every visitor
  also grants *write* access to the document, and since an edit returns a
  listing to review, one request per card would empty the gallery into a queue
  only a human can drain. This is deliberately stricter than the webhook's own
  reading of the same variable (where unset means enforce), because the gate is
  asking a different question: whether per-document access is *actually* being
  enforced here, which also needs the auth-webhook methods to have been
  registered on the Yorkie project — a manual step no environment variable can
  attest. So the operator affirms it, and a typo shuts the gallery instead of
  opening it.

`PUBLIC_TIER_OPEN` (`src/template/template-review.ts`) stays as a constant
rather than being deleted: it is the one line to flip if the gallery has to be
shut for a moderation incident or a migration, without reverting a feature or
teaching every deployment a new setting.

#### Seeding the gallery

Four operator commands fill a deployment's public gallery from the catalogue in
`src/template/seed/catalog/` (authored for this repo and Apache-2.0 licensed;
see that directory's `README.md` before adding to it) and from the official
forms in object storage, if any.

```bash
pnpm backend seed:templates:build --workspace <workspaceId> --author <userId>
pnpm backend template:dump --out catalog.json
pnpm frontend render:thumbnails catalog.json --out thumbs/
pnpm backend sync:templates:build --author <userId> --thumbnails thumbs/ \
  [--workspace <workspaceId>] [--event-timeout <seconds>] [--adopt] [slug...]
```

Every seed type — doc, slides, note, form, sheet and board — renders offline
and publishes through `sync:templates`. (The Playwright `register:templates`
command that published doc seeds through the Share dialog until docs rendered
offline is gone; listings it published are adopted with `--adopt`, below.)

The Nest commands run from `dist`, not through `tsx`: esbuild emits no
`design:paramtypes`, so a Nest context booted under `tsx` resolves every
injected dependency to `undefined`. The `:build` variants compile first.
`template:dump` boots no Nest context and runs through `tsx`.

**Official forms are data in the file bucket**, not code: `forms:push <dir>`
checks a directory of them and stores it (`form-templates/` under
`FILE_STORAGE_PREFIX`), and the three backend commands read them from there. A
deployment that stored none has none. In the image, which has no sources, run
`node dist/template/seed/forms/push-forms.js <dir>`. The storage key needs
`s3:ListBucket` for this, besides reading and writing objects. A form that
fails its checks is reported, left as it was, and makes the run exit non-zero.
Naming only templates of the code (`[slug...]`), or `template:dump --no-forms`,
does not touch the storage; otherwise storage that does not answer stops the
run.

**`seed:templates` only creates the documents** and writes their content
through the same writers the v1 content endpoints use. It does not publish
them.

**`template:dump` + `render:thumbnails` take the pictures offline.** The dump
is the catalogue as JSON, each seed with a `contentHash`; the renderer paints
each one in headless Chromium with the same model-driven function its editor
registers as a thumbnail source, encodes it with `encodeThumbnail` (the
1280 px WebP the Share dialog uploads), blocks every non-loopback request, and
writes `<slug>.webp` plus a `manifest.json` carrying each file's sha256 and the
`contentHash` it was rendered from. Every seed type is covered (a doc seed is
painted by the docs editor itself, mounted read-only offscreen over the seed's
document); a type with no renderer would be listed as `skipped`, and
`sync:templates` leaves it unpublished rather than publish an icon-only card.

**`sync:templates` publishes, updates and approves**, in-process, through the
guarded `TemplateService` methods only (`publish`, `update`, `submit`,
`review`) — no HTTP route, no session cookie, no API key. The thumbnail goes
into `publish()` itself, the one moment the review rules allow it:
`thumbnailId` is a `CARD_FIELD`, so attaching it after approval returns the
listing to review, and attaching it while `pending` is refused outright.

It is idempotent and resumable. A `TemplateSeedRecord` per seed holds only
what nothing else knows: the catalogue content it last wrote (`contentHash`)
and the root that write must leave (`writtenHash`), the thumbnail bytes it
uploaded as which image (`thumbnailHash`, `thumbnailId`), the listing it
published or adopted (`listingId`), and the content watermark it attests to
(`appliedAt`). Card drift is read from the listing's
own columns, so an edit made in the Share dialog is seen. A re-run does only
what changed:

| Listing | What the run does |
| --- | --- |
| none (also after an unpublish, or a first publish that never committed: the leftover record is discarded) | upload thumbnail → write the record → `publish` (unlisted, licensed) → write the catalogue content → wait for its event → quiet `submit` → approve. The record goes in before `publish` and names the listing once it returns; a run interrupted in between leaves a listing showing the record's thumbnail, which the next run recognises as its own and continues |
| exists with no record that owns it (published outside this command: by hand, or by the former `register:templates` — including by hand after a failed first publish or an unpublish left a record naming another listing, or no listing and another thumbnail) | skipped, no writes: "pass --adopt to take it over". With `--adopt` it is treated as entirely changed — new thumbnail recorded and attached with the catalogue card via `update` (a public + listed listing returns to review on that update), content rewritten, then approved, ending public + listed. A pending one with a card or thumbnail it did not apply, and a public + rejected one, are skipped as below even with `--adopt`. Once adopted the record names this listing and later runs need no flag |
| public + listed, nothing changed | nothing |
| card drifted (listing columns vs the catalogue), or thumbnail bytes changed / replaced from the dialog | `update` (returns it to review; the preview link is kept) → approve. Identical thumbnail bytes are not re-uploaded; a tags-only change needs no review |
| content changed, no record of a write of ours, or the document no longer holds what we wrote (edited by somebody else) | rewrite the document, wait for its `DocumentRootChanged` event to reach the listing, approve that watermark |
| pending, nothing changed | approve (an interrupted run) |
| rejected below the public tier | quiet `submit` → approve |
| removed, or public + rejected | skipped and reported — moderation is never reversed, and the service cannot resubmit a public listing |
| pending with a title, description, category or thumbnail it has not applied | skipped, naming which; decide it in `/admin/templates` first (a pending card is frozen). A tags-only drift is applied |

Every approval attests only to content this command wrote and saw land. A write
snapshots the listing's `contentChangedAt` first and waits, up to
`--event-timeout` seconds (default 30), for it to strictly advance past that
snapshot — a Yorkie-issued instant, never compared with this host's clock.
**It fails closed:** with the Yorkie event webhook unregistered no event
arrives, nothing is approved, and the seed fails with a message saying so; the
next run rewrites and waits again. A write replaces the document's **whole
root** — nothing that was there before survives — and records the hash of the
root the catalogue defines (`writtenHash`); it refuses to push unless the
document matches it. Because the first watermark advance is not necessarily
ours, approval does not trust it: before approving the command reads the
listing's watermark, re-reads the document, and refuses unless it still hashes
to the catalogue's root — somebody else edited it. That refusal fails one run,
not every run: a seed document belongs to the catalogue, so the next run sees
that the document no longer holds what it wrote and rewrites it (the
stranger's edit is replaced, never approved). Approval is by listing id, only
for seeds with a record, and echoes that watermark, so an edit whose event
lands afterwards makes `review()` refuse it — the check and the conditional
write behind it both carry the watermark. An edit whose event has *not* landed
when `review()` runs is approved against the older watermark and is public
until that event arrives (then hidden and returned to review); copies made in
that window are not recalled. Approval is also bound to the card the run
checked: after `submit()` freezes it, the listing is re-read and approval is
refused unless its title, description, category and thumbnail are still the
catalogue's. Submissions are made without the reviewer notification, since the
same run decides them; when anything after a quiet submit fails, the run sends
that notification after all, so a `pending` listing is never left with nobody
told. One run at a time: a
`pg_try_advisory_lock` on a dedicated connection refuses a second run
(`DATABASE_URL` must be a session-mode connection for that). A seed that fails
does not stop the others; the run exits non-zero if any did.
`test/template-sync.e2e-spec.ts` runs the command against the real
`TemplateService` on Postgres (`RUN_DB_INTEGRATION_TESTS=true`), and
`test/seed-content-attached.e2e-spec.ts` runs the content write and read-back
against a real Yorkie server for every seed type
(`RUN_YORKIE_INTEGRATION_TESTS=true`).

**`sync:templates` requires the webhook to be enforcing** — the same
`YORKIE_AUTH_WEBHOOK_ENFORCE=true` the server demands, because a public
listing's preview token would otherwise also grant write access — and
`WAFFLEBASE_ADMIN_IDS` to name the `--author`, who approves their own
submissions. The admin guard sits on the HTTP route, so the
`TemplateSync` class re-checks the allowlist and the enforcement setting itself
— at construction and before every seed — rather than leaving it to the CLI
that happens to call it; it mints no authority of its own. Before touching a
seed it also requires the `--author` to manage its document (workspace owner
or document author), since the content write goes through the backend's own
Yorkie identity ahead of any `TemplateService` method that would check it.
`--workspace` is an optional consistency check on where `seed:templates` put
the documents (an empty value is refused); `--event-timeout` is capped at
3600 seconds. `seed:templates` needs no such
ordering: it writes content through `YorkieService`, which authenticates to the
webhook as this backend (`src/yorkie/yorkie-service-token.ts`), so its writes
survive enforcement. The same token is what keeps the v1 content endpoints and
`DocumentCopyService` working with the webhook methods registered.

#### Reports

`POST /templates/:id/report` records that somebody objected and does nothing
else — it does not hide the listing, notify the publisher, or count toward a
threshold. A report that acted on its own would be a takedown anyone could
trigger. One row per reporter per listing (a unique index), authorized on "can
you see this listing", and throttled on the caller rather than their address.
Reporting is **public-tier only** — a report routes the listing to the global
reviewer allowlist with its preview token, and a workspace or unlisted listing
has its own trust boundary. Re-filing updates your reason but does not reopen a
closed report, so a dismissal cannot be forced back into the queue.

Closing a report is a **separate action from deciding the listing**: most
reports do not end in a takedown, and a queue that only empties when content is
removed pressures whoever drains it toward removing content. A takedown does
close every open report about the listing, inside the same transaction — a
reviewer who closes the tab mid-session must not leave reports that can never be
closed, since a second takedown on a `removed` listing is a `400`.

Submissions and re-reviews notify the allowlist (`template_review_queued`,
deduped per listing per day). Without that the queue is a page somebody has to
remember to open, while re-reviews arrive whenever anyone edits an approved
template's document.

### Miro import (`/workspaces/:workspaceId/miro/import`)

Reads a Miro board on the caller's behalf so it can be imported as a
`"board"` document (design: [`docs/design/board/board-miro-import.md`](../../docs/design/board/board-miro-import.md)).

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `POST` | `/workspaces/:wid/miro/import` | JWT (member) | Fetch a Miro board's items + connectors (`{ token, boardUrl }`) and return `{ items, connectors, notes }` |

The caller supplies their own Miro access token in the request body. It is used
for that request only — **never stored, never logged, and never returned**;
there is no Miro credential in the database and no Prisma model for it. Items
and connectors come from two separate paginated Miro endpoints (`/items` does
not include connectors). Image bytes are downloaded with the token (Miro's
`imageUrl` is auth-scoped and expires in ~60s) and re-uploaded into the
workspace image bucket, so the stored document references a stable wafflebase
URL. Anything skipped — unsupported item types, failed images, a truncated or
stalled read — is reported back in `notes` and surfaced to the user rather than
dropped silently.

### Analytics

`POST /internal/analytics/view-events` is a beacon endpoint (share-token
attributed, no JWT required) that batches client view events onto Kafka;
disabled (no-op) when `WAFFLEBASE_KAFKA_ADDRESSES`/`WAFFLEBASE_KAFKA_TOPIC`
are unset. `GET /documents/:id/analytics` requires JWT auth and is
manager-gated (workspace owner or document author); it queries the
StarRocks warehouse and returns `enabled: false` with empty metrics when
`WAFFLEBASE_STARROCKS_DSN` is unset.

`GET /workspaces/:workspaceId/analytics` (the Overview tab) is
workspace-member-gated and aggregates views across the workspace's documents
(totals + per-document ranking), reusing the same StarRocks warehouse.

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `POST` | `/internal/analytics/view-events` | Optional JWT (share token) | Ingest a batch of client view events (`{ shareToken, events }`) |
| `GET` | `/documents/:id/analytics` | JWT (manager) | Get document view analytics (`?from=&to=`, defaults to last 30 days) |
| `GET` | `/workspaces/:wid/analytics` | JWT (member) | Workspace-aggregate analytics: totals, members vs share links, audience, by type, per-document ranking (`?from=&to=`) |
| `POST` | `/internal/analytics/member-view-events` | JWT | Ingest a signed-in member's editor view events (`{ documentId, events }`); stored under a keyed pseudonym, dropped when the member opted out |
| `GET` / `PUT` | `/analytics/record-views` | JWT | Read / set the caller's "Record my document views" setting (`{ recordViews }`) |
| `GET` | `/workspaces/:wid/analytics/realtime` | JWT (member) | Who is in which document now, edited in the last 30 min, live share viewers (Postgres; no warehouse needed — only `shareViewersNow` reads the warehouse, and is `null` without one or when it does not answer within ~2.5 s) |
| `GET` | `/workspaces/:wid/analytics/content` | JWT (member) | Document counts, by type, created/edited in range, stale, most discussed in chat (`?from=&to=`) |
| `GET` | `/workspaces/:wid/analytics/sharing` | JWT (owner) | Live share links: totals, by role, never/soon expiring, newest 100 |
| `POST` | `/workspaces/:wid/share-links/revoke` | JWT (owner) | Bulk revoke from the Sharing tab (`{ ids }`, 1–100 unique); deletes those of the workspace's links in one statement, skips the rest. Returns `{ revoked }`; non-owners get `404` |

Member view pseudonyms are keyed by `ANALYTICS_PSEUDONYM_KEY`, falling back to
`JWT_SECRET`; with neither, or a key under 32 characters, member views are
not recorded. Rotating the key
counts every member as a new unique viewer from then on. Every workspace
analytics route — Overview (`/workspaces/:wid/analytics`) included — answers
404, not 403, to a non-member, and Sharing answers the same 404 to a member
who is not the owner. See
[workspace-analytics-tabs.md](../../docs/design/workspace-analytics-tabs.md).

#### Local smoke test

The analytics pipeline runs off Kafka + StarRocks, provided as an **opt-in**
Docker Compose profile (kept out of the default stack):

```bash
docker compose --profile analytics up -d   # + the default postgres/yorkie/minio
```

Then point the backend at it in `packages/backend/.env`:

```env
WAFFLEBASE_KAFKA_ADDRESSES=localhost:29092
WAFFLEBASE_KAFKA_TOPIC=wafflebase-view-events
WAFFLEBASE_STARROCKS_DSN=root:@tcp(localhost:9030)/wafflebase
```

Open a document via a share link to emit events, then visit the workspace
**Analytics** tab (`/w/:workspaceId/analytics`). With the env vars unset the
whole pipeline is a no-op and the dashboard shows "not enabled" — the app is
unaffected.

### Notifications (`/notifications`)

In-app notifications for the header bell (design:
[`docs/design/notifications.md`](../../docs/design/notifications.md)). All
routes require JWT authentication and are scoped to the caller — one user can
never read or mark another user's notifications.

| Method | Route | Description |
|--------|-------|-------------|
| `POST` | `/notifications/comment` | Client report of a comment event (mention / reply / resolve) |
| `GET` | `/notifications` | 20 most recent for the caller (`?before=<ISO 8601>&beforeId=<id>` composite cursor, strictly ISO-validated; `beforeId` without `before` is a 400) |
| `GET` | `/notifications/unread-count` | `{ count }` |
| `POST` | `/notifications/read` | `{ ids? }` — omitted marks everything read |
| `GET` | `/notifications/stream` | SSE badge stream |

Comments live inside Yorkie CRDT documents and never pass through this
backend, so the **client reports** comment events and the server authorizes
them: the actor must belong to the document's workspace, and so must every
recipient (non-members are dropped, not rejected). The actor never notifies
themselves, previews are truncated to 200 characters with control and
invisible formatting characters stripped, one report fans out to at most 20
recipients, and the endpoint is throttled to 30 reports per minute **per
authenticated user** (`UserThrottlerGuard`, which keys the bucket on the
caller rather than their IP; the global per-IP bucket still applies on top). A
repeated report is absorbed by a unique index rather than creating a second
row.

That still permits a sustained 30 × 20 rows per minute into peers' inboxes,
and nothing is deleted — a workspace peer can make another member's inbox
noisy. Bounding that needs a per-recipient ceiling or the retention job, both
deferred; see `docs/design/notifications.md`.

`workspace_member_joined` is the exception: it is created server-side in
`WorkspaceService.acceptInvite()`, where the backend already has authority,
and goes to the workspace owners plus the invite's creator.

`/notifications/stream` carries `{ unreadCount, latestId }` only — the client
refreshes its badge from the stream and fetches the list when the dropdown
opens. Delivery is an in-process hub (instant for notifications created on the
same replica) merged with a 60-second database re-check, which is what makes
the stream correct across multiple replicas without Redis or Kafka. No
environment variable configures any of this.

### Push devices (`/push/devices`)

Every new notification row is also pushed to the recipient's iOS devices
through APNs, when `APNS_*` is configured (see the environment variables).
Both routes need the session cookie (an API key has no device) and are
throttled to 30 per minute per user.

| Method | Route | Description |
|--------|-------|-------------|
| `POST` | `/push/devices` | `{ token, platform: "ios", environment: "sandbox" \| "production" }` → 204. Idempotent upsert on the token; a token another account registered moves to the caller. The oldest devices beyond 10 per user are dropped |
| `DELETE` | `/push/devices/:token` | → 204. Removes the caller's own device; anybody else's token, or an unknown one, is a no-op |

`token` is the APNs device token in lowercase hex. The iOS app hands it to
the page as `window.__WAFFLEBASE_APNS__` plus a `wafflebase:apns-token`
event; the frontend registers it while signed in and unregisters it on
sign-out (`src/lib/apns-token.ts` in the frontend).

The push is fanned out from `NotificationService`'s insert, after the rows
are written and only for the rows actually written (a deduplicated repeat
pushes nothing), and is never awaited by the request that created it: a push
failure is logged and dropped, never a failed notification. The title is the
sentence the bell shows, the body is the row's preview, and `path` is the
route the bell row opens: `src/push/push-message.ts` calls the bell's own
`notificationSentence` / `notificationHref` from
`@wafflebase/core/notification`. Pushes about one document stack together
(`thread-id`), and a template's or webhook's newer state replaces the older
push (`apns-collapse-id`). A device APNs reports gone — 410, `Unregistered`
or `BadDeviceToken` — is deleted; a 410 spares a device registered again
after the token died.

### Share extension (`/auth/share-tokens`, `/share`)

The iOS share extension's credential and routes
([ios-share-extension.md](../../docs/design/ios-share-extension.md)). A
share token is `wfs_` + 32 random bytes (base64url), stored as a sha256 in
`ShareToken`, bound to one user and one device, and valid for 30 days. It is
minted only from a session and accepted only by `ShareTokenGuard` on the
`/share` routes: `JwtAuthGuard` and `CombinedAuthGuard` refuse it.

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `POST` | `/auth/share-tokens` | JWT | `{ deviceId: uuid }` → `{ token, expiresAt }`. Revokes the caller's earlier tokens for that device and deletes its revoked or expired rows. 20 per minute per user, shared by every `/auth/share-tokens` route |
| `GET` | `/auth/share-tokens` | JWT | → `[{ deviceId, prefix, createdAt, lastUsedAt, expiresAt }]`: the caller's live (not revoked, not expired) tokens, newest first. Never the hash |
| `DELETE` | `/auth/share-tokens` | JWT | → 204. Revokes every live token of the caller on every device; idempotent |
| `DELETE` | `/auth/share-tokens/:deviceId` | JWT | → 204. Revokes the caller's tokens for the device (sign-out); idempotent |
| `GET` | `/share/me` | Share token | `{ user: { id, name, email }, workspaces: [{ id, name }] }` |
| `GET` | `/share/workspaces/:wid/channels` | Share token | `[{ id, kind, name, lastMessageAt }]`: the channels and DMs the user is in, not archived, most recent first; `[]` while the workspace has chat off. A DM's `name` is the other members' names |
| `GET` | `/share/workspaces/:wid/folders` | Share token | `[{ id, name, parentId }]`, every folder, flat |
| `POST` | `/share/workspaces/:wid/uploads` | Share token | Multipart: `files` (0–10), `target` (`channel` \| `folder`), `channelId`, `folderId`, `text`, `clientId` → `{ documents: [{ id, type, title, url }], message?: { id, channelId } }` |

Each file becomes a pdf/image/file document, as an upload from the documents
list does. A `folder` share needs a file and goes to `folderId` or the root.
A `channel` share needs a file or `text`; its documents go to the workspace
root and one message is posted, `text` then each document's URL on its own
line, which chat turns into cards. Every refusal (membership, channel access,
archive, size, body length) is checked before the first file is stored, and
a retried `clientId` answers the earlier message without storing again.
A workspace or channel the user cannot read is 404, as in chat.

### Chat (`/workspaces/:workspaceId/chat`)

Workspace chat: public and private channels, DMs of 2–8 people, threads,
edit and soft delete, and a per-member read position that drives unread
counts (design: [`docs/design/chat.md`](../../docs/design/chat.md)). All
routes require JWT authentication; `:workspaceId` accepts the workspace id
or its slug. A channel the caller cannot read — another workspace's, a private
one they are not in, any channel once they leave the workspace — answers
`404`, the same as an unknown id.

Chat is opt-in per workspace: `Workspace.chatEnabled` (default `false`) is
returned with every workspace and set by an owner with
`PATCH /workspaces/:id` `{ "chatEnabled": true }`. While it is off, every
`/workspaces/:wid/chat/**` route below answers a member `403` with
`{ statusCode, message, error: { code: "CHAT_DISABLED", message } }`, as do the
`/api/v1` chat and agent task routes (except `complete`), and no chat
notification is written. `/chat/stream`, `/chat/emoji/recent` and a person's own
presence settings name no workspace, so they stay open. Channels and messages
are kept
([`docs/design/chat-first-workspace.md`](../../docs/design/chat-first-workspace.md)).

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/workspaces/:wid/chat/channels` | Channels the caller can see, with `unreadCount` / `mentionCount` |
| `POST` | `/workspaces/:wid/chat/channels` | Create a public/private channel (`{ kind, name, topic? }`), or find-or-create a DM (`{ kind: 'dm', userIds }`) |
| `PATCH` | `/workspaces/:wid/chat/channels/:cid` | Rename, topic, archive/unarchive — channel creator or workspace owner; never a DM |
| `GET` | `/workspaces/:wid/chat/channels/:cid/members` | Who is in a public or private channel, each row with the caller's `canRemove` |
| `POST` | `/workspaces/:wid/chat/channels/:cid/members` | No `userIds`: join a public channel. With `userIds`: invite |
| `DELETE` | `/workspaces/:wid/chat/channels/:cid/members/me` | Leave (not a DM, not the default channel) |
| `DELETE` | `/workspaces/:wid/chat/channels/:cid/members/:userId` | Remove someone else — the channel's creator or a workspace owner (an owner only by an owner); not a DM or the default channel |
| `GET` | `/workspaces/:wid/chat/channels/:cid/messages` | 50 per page, ascending `seq`: `?before=` / `?after=<seq>`, `?thread=<rootId>` |
| `POST` | `/workspaces/:wid/chat/channels/:cid/messages` | `{ body, threadRootId?, alsoInChannel?, clientId? }`; 30 per 10 s per user. A repeated `clientId` returns the first message; a reply to a deleted root is `409` |
| `GET` | `/workspaces/:wid/chat/documents/:documentId/channels` | Channels the caller is in where the document was most recently shared (≤20), for the editor chat panel |
| `GET` | `/workspaces/:wid/chat/channels/:cid/files` | Documents linked in the channel, newest share first, one row per document (`?limit=` 1–100, `?before=<cursor>`); 120 per minute per user, as is the shared-in read |
| `POST` | `/workspaces/:wid/chat/channels/:cid/read` | `{ seq }` — never moves backwards, capped at the channel's last `seq` |
| `POST` | `/workspaces/:wid/chat/channels/:cid/unread` | `{ seq }` — Mark unread: read position to `seq - 1`, backwards too; returns the channel summary |
| `GET` | `/workspaces/:wid/chat/messages/:mid` | One message (a bell deep link learns whether it is a thread reply) |
| `PATCH` | `/workspaces/:wid/chat/messages/:mid` | Edit one's own message (`{ body }`) |
| `DELETE` | `/workspaces/:wid/chat/messages/:mid` | Soft-delete one's own message, or (a workspace owner) anyone's in a channel the owner can read: the row and its `seq` stay, the body is cleared |
| `GET` | `/workspaces/:wid/chat/search` | `?q=` (2+ characters): live messages in the caller's member channels, newest first, as `{ results: [{ messageId, channelId, seq, threadRootId, author, createdAt, snippet }], cursor }` (`?limit=` 1–50, `?before=<cursor>`); 120 per minute per user. `pg_trgm` index (migration `20261204000000_chat_message_search`) |
| `GET` | `/workspaces/:wid/chat/channels/:cid/context` | A two-way window around `?message=<id>`, `?around=<seq>` or `?at=<date>` (`?thread=`, `?limit=` 1–100) so a message link or **Jump to…** reaches its target without marking anything read ([`chat-message-links.md`](../../docs/design/chat-message-links.md)) |
| `GET` | `/workspaces/:wid/chat/messages/:mid/reactions` | Reactions on a message, counted per emoji ([`chat-reactions.md`](../../docs/design/chat-reactions.md)) |
| `GET` | `/workspaces/:wid/chat/messages/:mid/reactions/:code` | Who reacted with one emoji |
| `PUT` / `DELETE` | `/workspaces/:wid/chat/messages/:mid/reactions/:code` | Add or remove the caller's reaction; idempotent, throttled |
| `GET` | `/chat/emoji/recent` | The caller's recently used emoji for the picker |
| `GET` | `/workspaces/:wid/chat/emoji` | The workspace's custom emoji, by name ([`chat-custom-emoji.md`](../../docs/design/chat-custom-emoji.md)) |
| `POST` | `/workspaces/:wid/chat/emoji` | Upload one: multipart `name` + `file` (PNG/GIF/WebP, ≤ 256 KB); throttled 10/min |
| `DELETE` | `/workspaces/:wid/chat/emoji/:id` | Delete one (uploader or owner), with its reactions and recents |
| `POST` | `/workspaces/:wid/chat/channels/:cid/typing` | Relay a typing signal to the channel's connected members; stored nowhere ([`chat-presence.md`](../../docs/design/chat-presence.md)) |
| `GET` | `/workspaces/:wid/chat/presence` | Active/away state of the workspace's members |
| `PUT` | `/chat/presence` | Heartbeat for this connection's `ChatPresence` row: `{ connectionId, state, documentId? }`, the document the tab shows |
| `GET` / `PUT` | `/chat/presence/away` | Read or set **Set yourself away** |
| `GET` / `PUT` | `/chat/presence/show-document` | Read or set **Show which document I'm in** (`{ show }`) |
| `GET` | `/workspaces/:wid/chat/presence/:userId/location` | Where a member is: `{ location: { kind: 'document', id, type, title } \| { kind: 'restricted' } \| { kind: 'none' } \| null }`; a title only for a live document of `:wid` ([`chat-presence.md`](../../docs/design/chat-presence.md#where-a-person-is)) |
| `GET` | `/chat/stream` | Per-user SSE across every workspace: `ready`, `message`, `update`, `channel`, `reaction`, `typing`, `presence`, `location`, `ping` |

A post allocates the channel's next `seq` under its row lock inside the
insert transaction, so a channel's order is total and gap-free, and
`?after=<seq>` is the catch-up cursor. An archived channel is read-only:
posting, editing and deleting answer `409`. Mention tokens
(`@[username](userId)`) are rewritten to the target's real username on post
and edit, and a token naming somebody outside the workspace is flattened to
plain `@name`. Mentions and thread replies reach the bell through the
`Notification` table (`chat_mention`, `chat_thread_reply`), each recipient
checked against their own access to the channel; a message in a DM raises
one folded `chat_dm` row per DM per recipient, read once they have read
that far.

A message body's links to this deployment's documents become
`ChatDocumentRef` rows, each stored only for a live document in the
channel's own workspace, and come back on the message as `refs` (title and
type read at read time). An edit replaces them and a delete clears them.

The stream carries ids only. `ready` opens every (re)connect and is the
client's cue to re-read unread counts and catch the open channel up;
`message` is `{ workspaceId, channelId, seq, threadRootId, authorId }`;
`update` (an edit or delete) is `{ workspaceId, channelId, messageId,
threadRootId }` and the client refetches that message; `channel` (a rename,
topic, archive or unarchive) is `{ workspaceId, channelId }` and the client
refetches its channel list; `reaction`, `typing` and `presence` carry ids
and state for those features; `ping` is a 25 s keep-alive. A public channel's
events go to every connected member of its workspace — any of them may read
it — and a private channel's or DM's to its members. Delivery across replicas is Postgres `LISTEN/NOTIFY` on the
`chat` channel (`ChatBus`), fanned out per replica by `ChatHub` to the
connected members of the channel from a member cache that a membership event
evicts, that expires after 60 s in case that event was lost, and that a
listener reconnect clears. A reconnect also sends `ready` down every open
stream, since whatever was NOTIFYed during the outage never arrived. On
`ready` the client re-reads the open channel's whole loaded range (so it
picks up missed edits and deletes, not only appends) and invalidates its
threads and other cached channels. A missed event costs latency, never
messages. The listener's connect and `LISTEN` are bounded at 10 s, so a
database that accepts TCP and then stalls reaches the retry path instead of
holding boot open.

### Bots (`/workspaces/:workspaceId/bots`)

Chat **bot members** that a member's own host answers for (design:
[`docs/design/agent-runner.md`](../../docs/design/agent-runner.md); user
guide: `packages/documentation/developers/bots.md`). JWT authentication
except `/auth/pair`.

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/workspaces/:wid/bots` | The workspace's bots, owners and connected hosts |
| `POST` | `/workspaces/:wid/bots` | Create a bot |
| `DELETE` | `/workspaces/:wid/bots/:botId` | Delete a bot and revoke its keys — its creator or a workspace owner |
| `DELETE` | `/workspaces/:wid/bots/:botId/hosts/:apiKeyId` | Disconnect one host |
| `POST` | `/workspaces/:wid/bots/:botId/pairing-codes` | A one-time pairing code, valid 10 minutes |
| `POST` | `/auth/pair` | Exchange a pairing code for the bot's key (unauthenticated; 10 per minute) |

A host then works the bot's tasks over
`/api/v1/workspaces/:wid/agent/tasks` (`next?wait=0..240`, `:taskId/thread`,
`:taskId/reply`, `:taskId/complete`) with a key whose only scope is `agent`;
that key gets `403` on every other route.

### Reports and blocks

Users report chat messages and document comments, and block other users
(`docs/design/report-and-block.md`, App Store Guideline 1.2).

| Route | Who |
| --- | --- |
| `POST /workspaces/:workspaceId/reports` | Anyone who can read the message (chat) or is a member (comment) |
| `POST /documents/:documentId/reports` | A member of the document's workspace, or a signed-in reader with `shareToken` for a live share link to it (comments) |
| `GET /documents/:documentId/reports/mine` | Any signed-in user; only the comments they reported there, to hide them |
| `GET /admin/reports?status=open` | `WAFFLEBASE_ADMIN_IDS` |
| `POST /admin/reports/:id` `{ outcome, note?, removeContent? }` | `WAFFLEBASE_ADMIN_IDS` |
| `GET /admin/summary` | `WAFFLEBASE_ADMIN_IDS`; counts of waiting template reviews, template reports and content reports, for the account menu |
| `GET /admin/accounts?q=` | `WAFFLEBASE_ADMIN_IDS`; up to 50 people whose name or email contains `q`, or the suspended accounts without it |
| `POST /admin/accounts/:id/suspend`, `POST /admin/accounts/:id/restore` | `WAFFLEBASE_ADMIN_IDS`; `400` for yourself or a bot. Suspending refuses every credential of the account at once ([design](../../docs/design/oidc-login.md)) |
| `GET /users/me/blocks`, `PUT`/`DELETE /users/me/blocks/:userId` | The caller |

A report notifies the workspace owners who can read the content and every
admin, and logs a `warn` line. A deployment with no admin logs an
`error` per report instead. A workspace owner can delete any message in a
channel they can read; that closes the open reports about it.

### Audit log (`/workspaces/:workspaceId/audit-log`)

Who changed access and documents (design:
[`docs/design/audit-log.md`](../../docs/design/audit-log.md)). JWT only.
Services record through `AuditService.record(entry, tx?)`, inside the change's
transaction where there is one. Outside one, a failed write never fails the
change; it logs `audit row lost: …` at `error`.

| Route | Who |
| --- | --- |
| `GET /workspaces/:wid/audit-log?action=&actorId=&from=&to=&cursor=&limit=` | Owner. `{ events, nextCursor }`, newest first; `action` is a name or a group (`share_link`), `to` is exclusive |
| `GET /workspaces/:wid/audit-log/actors` | Owner. Everyone the log names, for the filter |
| `GET /workspaces/:wid/audit-log/export` | Owner. The same filters as CSV, the newest 50,000 rows; `X-Audit-Log-Truncated: true` when there were more |
| `GET /admin/audit-log`, `/admin/audit-log/export` | `WAFFLEBASE_ADMIN_IDS`; events of no workspace (accounts, deleted workspaces) |

### Webhooks (`/workspaces/:workspaceId/webhooks`)

Outbound, owner-managed webhooks: Wafflebase POSTs a thin, signed
[Standard Webhooks](https://www.standardwebhooks.com/) event when something
happens in the workspace (design:
[`docs/design/webhooks.md`](../../docs/design/webhooks.md)). All routes are
**JWT only** — a leaked `write`-scoped API key must not be able to register an
exfiltration endpoint — and every route except the list is **owner only**.
Another workspace's webhook or delivery id answers `404`.

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/workspaces/:wid/webhooks` | `{ enabled, canManage, webhooks }`; members get host-only rows (no `url`) |
| `POST` | `/workspaces/:wid/webhooks` | Create (`{ name, url, events, documentTypes, folderIds }`, empty list = all) → `{ webhook, test }` |
| `GET` | `/workspaces/:wid/webhooks/:id` | Detail |
| `PATCH` | `/workspaces/:wid/webhooks/:id` | Partial update → `{ webhook, test }`; `test` only when the URL changed |
| `DELETE` | `/workspaces/:wid/webhooks/:id` | Delete, deliveries included (`204`) |
| `POST` | `/workspaces/:wid/webhooks/:id/test` | Send a signed `webhook.test` now |
| `POST` | `/workspaces/:wid/webhooks/:id/reveal-secret` | `{ secret, previousSecret, previousExpiresAt }` |
| `POST` | `/workspaces/:wid/webhooks/:id/rotate-secret` | `{ overlapHours? }` (1–168, default 24); `409 rotation_in_progress` during an overlap |
| `POST` | `/workspaces/:wid/webhooks/:id/enable` | `{ recoverSince? }` re-queues failed deliveries created since then; the caller becomes `createdBy` |
| `POST` | `/workspaces/:wid/webhooks/:id/disable` | Turn off (`manual`); queued deliveries are marked failed |
| `GET` | `/workspaces/:wid/webhooks/:id/deliveries` | Delivery log, newest first (`?status=failed&before=&beforeId=&limit=`) |
| `GET` | `/workspaces/:wid/webhooks/:id/deliveries/:deliveryId` | One delivery with payload and response excerpt |
| `POST` | `/workspaces/:wid/webhooks/:id/deliveries/:deliveryId/redeliver` | Pull the next attempt to now, same `webhook-id` |
| `GET` | `/workspaces/:wid/members/:userId/removal-impact` | `{ privateChannelsDeleted, webhooksDisabled }` for the removal confirm (owner, or the member themself) |

Refusals carry a `code`: a URL the SSRF guard refuses is a `400` with
`{ code, message, address? }` (`private_address`, `scheme_not_allowed`,
`dns_failed`, …); the eleventh webhook is `409 limit_reached`; a redeliver on a
disabled webhook is `409 webhook_disabled`; a create without an encryption key
is `503 secrets_key_missing`.

**Delivery.** Events are written to `WebhookDelivery` inside the domain
write's transaction (a transactional outbox), and `pg_notify('webhook', …)`
wakes `WebhookDeliveryWorker` on every replica on commit, with a 5 s poll as
the fallback. Claims use `FOR UPDATE SKIP LOCKED` under one advisory lock, so
two replicas never send the same row and an endpoint never has more than two
requests open; rows are picked per webhook, so one webhook's backlog never
holds up another's. Sends go through `common/safe-outbound.ts`, which re-resolves
the host, connects only to the address it checked, refuses redirects, and
caps the response. Retries: immediately, 5 s, 5 m, 30 m, 2 h, 5 h, 10 h,
10 h (±10 %), then `failed`; a `410` turns the webhook off at once; a `429`
honours `Retry-After` up to an hour. A webhook failing for three days is
turned off, with a `webhook_failing` notification to every owner after two
days (always at least a day before the disable) and `webhook_disabled` when it
happens; a failure more than a day after the previous attempt starts a new
streak. Any disable fails the webhook's queued rows and records the oldest
as `recoverFrom`, the default re-enable recovery point. Delivery rows are kept 30 days. The per-webhook cap is 1,000
deliveries an hour; rows over it wait and the overflow is logged.

**`document.content_updated`** comes from the Yorkie `DocumentRootChanged`
webhook, which only upserts a `WebhookContentPending` row and returns. The
worker flushes a row once the document has been quiet for
`WAFFLEBASE_WEBHOOK_QUIET_MS`, or `WAFFLEBASE_WEBHOOK_MAX_WAIT_MS` after the
window opened. `/api/v1` content writes record their API key on that row
(`data.api_writers`), or the OAuth app and user for `wfo_` tokens
(`data.oauth_writers`), so an agent can recognize its own writes. The event has
no actor and is lost if Yorkie's event is.

### API Keys (`/workspaces/:workspaceId/api-keys`)

All API key endpoints require JWT authentication.

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `POST` | `/workspaces/:wid/api-keys` | JWT (Member) | Create API key (returns raw key once) |
| `GET` | `/workspaces/:wid/api-keys` | JWT (Member) | List non-revoked API keys — own, or all for an owner |
| `DELETE` | `/workspaces/:wid/api-keys/:id` | JWT (Member) | Revoke API key (soft-delete) — own, or any for an owner |

Minting is open to **any member**, not just the owner. A key authenticates as
the user who created it (`ApiKeyStrategy` puts `createdBy` into the request
identity) and `WorkspaceScopeGuard` re-checks that membership on every request,
so a member's key carries exactly the authority that member already holds in the
web UI — and `/api/v1` exposes no workspace administration for it to reach.
Gating minting on ownership bought no safety; it only shut members out of the
CLI and the v1 API.

Visibility and revocation are scoped by creator instead: a member sees and
revokes their own keys, an owner administers every key in the workspace. A
member naming somebody else's key gets **404, not 403** — whether this
workspace holds another member's integration is itself workspace information,
and there is no reason to leak it in order to justify a refusal.

A key dies with the membership that justified it:
`WorkspaceService.removeMember` revokes the departing member's keys outright,
and `WorkspaceScopeGuard` refuses any that survive out of band.

### OAuth 2.1 authorization server (`/oauth`, `/.well-known`)

Lets agents (Muse, Claude, ChatGPT) connect to the remote MCP server with a
consent click instead of a pasted API key. Design:
[docs/design/remote-mcp.md](../../docs/design/remote-mcp.md).

| Method | Route | Auth | Description |
|--------|-------|------|-------------|
| `GET` | `/.well-known/oauth-protected-resource` (and `/mcp` suffix) | - | RFC 9728 metadata; `resource` = `${PUBLIC_API_URL}/mcp` |
| `GET` | `/.well-known/oauth-authorization-server` | - | RFC 8414 metadata (S256 only, CIMD supported, `iss` in responses) |
| `GET` | `/oauth/authorize` | Browser | Validates client, exact redirect URI, PKCE S256 and `resource`; parks the request (10 min) and redirects to `${FRONTEND_URL}/oauth/consent?request=<id>`. A bad client or redirect URI gets an error page, never a redirect |
| `GET` | `/oauth/authorize/requests/:id` | JWT | Consent-page data: client, requested scopes, the caller's workspaces |
| `POST` | `/oauth/authorize/decision` | JWT + `Origin` = `FRONTEND_URL` | `{ requestId, approve, workspaceId, scopes }` → `{ redirectUrl }` with `code` (single use, 60 s), `state`, `iss`; a denial carries `error=access_denied` |
| `POST` | `/oauth/token` | Client | Form or JSON. `authorization_code` (PKCE) and `refresh_token` (rotated; replaying a used one revokes its family) |
| `POST` | `/oauth/register` | - | RFC 7591, public clients only, 20/min per IP |
| `POST` | `/oauth/revoke` | Client | RFC 7009 |
| `GET` | `/oauth/grants` | JWT | The caller's connected apps |
| `DELETE` | `/oauth/grants/:id` | JWT | Revoke one (and every token under it) → `204`; another user's grant is `404` |

Access tokens are `wfo_…` (1 h), refresh tokens `wfr_…` (30 d); only sha256
hashes are stored. `CombinedAuthGuard` accepts a `wfo_` bearer on `/api/v1`
with the same request identity as an API key (`isApiKey`, `workspaceId`,
`scopes`) plus `oauthGrantId`, so the workspace and write-scope guards apply
unchanged. A token stops working the moment its grant is revoked or the user
leaves the workspace.

Clients are identified three ways: a **Client ID Metadata Document** URL
(fetched over an SSRF guard — https only, public addresses only, 5 s, 64 KB,
cached 1 h — and its `client_id` must equal the URL), a **dynamically
registered** id, or a **pre-registered** client. Create a pre-registered
(confidential) client for a directory that hands out fixed credentials:

```bash
pnpm --filter @wafflebase/backend oauth:create-client \
  --name "Muse" --redirect-uri https://muse.example/callback \
  [--uri https://muse.example] [--logo-uri https://…] \
  [--auth-method client_secret_basic|client_secret_post|none]
```

It prints `client_id` and `client_secret` once (needs `DATABASE_URL`).
Expired requests, codes and tokens, and dynamically registered clients
unused for 30 days, are pruned hourly.

A directory that reviews with its own username/password test users (Muse
does, and wants no 2FA) gets temporary reviewer accounts instead of OAuth
ones (`docs/design/remote-mcp.md` § Reviewer sign-in). Generate one entry
per account and join them with `;` in `REVIEW_LOGIN_ACCOUNTS`:

```bash
pnpm --filter @wafflebase/backend review-login:hash reviewer@example.com [--days N]
```

It reads the password from stdin (hidden on a terminal, or piped) and prints
`email=scrypt$…$…@YYYY-MM-DD`, expiring at the end of the UTC day `N` days
from today (default 14, at most 31). When the review ends, unset the
variable — that revokes the accounts' sessions, connector tokens and API
keys — and
delete the review users' data.

### REST API v1 (`/api/v1/`)

All v1 endpoints accept both JWT cookies and `Authorization: Bearer wfb_...` API key auth.

Every mutating v1 route (`POST` / `PUT` / `PATCH` / `DELETE`) additionally
requires the `write` scope from an API-key caller — enforced for the whole
surface by `ApiKeyWriteScopeGuard`, not per handler. JWT callers are
unaffected; their authority is workspace membership and document ownership.

#### Documents

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/api/v1/workspaces/:wid/documents` | List documents in workspace (`?include=editors` adds who is editing each; off by default, it fans out to Yorkie per document) |
| `POST` | `/api/v1/workspaces/:wid/documents` | Create document (`{ title }`) |
| `GET` | `/api/v1/workspaces/:wid/documents/:did` | Get document metadata |
| `PATCH` | `/api/v1/workspaces/:wid/documents/:did` | Update document (`{ title }`) or file it (`{ folderId }`, `null` = root) |
| `POST` | `/api/v1/workspaces/:wid/documents/:did/copy` | Duplicate as `<title> (copy)` |
| `DELETE` | `/api/v1/workspaces/:wid/documents/:did` | Move to the trash; `?permanent=true` deletes a trashed document for good |
| `POST` | `/api/v1/workspaces/:wid/documents/:did/restore` | Restore a trashed document |
| `GET` | `/api/v1/workspaces/:wid/documents/:did/fields` | List the fields of a fillable form (`doc` only; `404` `NO_FIELD_LIST` when it has none) |
| `POST` | `/api/v1/workspaces/:wid/documents/:did/fields/fill` | Fill them (`{ values, clear?, overwrite?, allowOverflow? }`), all or nothing; 20/min per user |

`PATCH` reads `title` and `folderId` independently — omitting `folderId` leaves
the document where it is, and `null` returns it to the workspace root. A rename
is open to any member; filing it elsewhere is manager-gated, matching the web
`PATCH /documents/:id`. There is no cross-workspace move on this surface: an
API key is bound to one workspace. `POST .../copy` runs the same
`DocumentCopyService` the web "Make a copy" does and is gated on membership
alone, since a copy never touches the source.

`Document.fieldList` holds what a form's blanks are. Only `sync:templates`
and `seed:templates` write it, and a copy carries it. `PrismaService` omits the column from every
query that does not ask for it, so no response returns it by accident. Design:
[`docs/design/docs/docs-fillable-forms.md`](../../docs/design/docs/docs-fillable-forms.md).

#### Folders

| Method | Route | Description |
|--------|-------|-------------|
| `POST` | `/api/v1/workspaces/:wid/folders` | Create a folder (`{ name, parentId? }`) |
| `GET` | `/api/v1/workspaces/:wid/folders` | List folders (flat; `parentId` builds the tree) |
| `PATCH` | `/api/v1/workspaces/:wid/folders/:folderId` | Rename (`{ name }`) or move (`{ parentId }`, `null` = root) |
| `DELETE` | `/api/v1/workspaces/:wid/folders/:folderId` | Delete a folder |

The API-key-capable equivalent of the JWT-only folder routes above, delegating
to the same `FolderService` — so the cycle guard and the non-destructive delete
(descendants cascade, their documents return to the workspace root) are one
implementation. The routes are **nested under the workspace** rather than
copied as `folders/:id`, because `WorkspaceScopeGuard` is what refuses a key
minted for another workspace and it reads `:workspaceId` out of the path;
mounting `CombinedAuthGuard` on the bare web routes would leave nothing for it
to check. A folder in another workspace answers `404`, not `403`. Renaming is
open to any member, moving and deleting are manager-gated.

#### Images and fonts

| Method | Route | Description |
|--------|-------|-------------|
| `POST` | `/api/v1/workspaces/:wid/images` | Upload an image (multipart `file`; PNG, JPEG, GIF or WebP, 10 MB) |
| `GET` | `/api/v1/workspaces/:wid/images/:imageId` | Fetch an image; also with a share link's `?token=` |
| `DELETE` | `/api/v1/workspaces/:wid/images/:imageId` | Delete an image |
| `POST` | `/api/v1/workspaces/:wid/fonts` | Store a font embedded in an imported deck (multipart `file`; TrueType or OpenType, 10 MB) |
| `POST` | `/api/v1/workspaces/:wid/media` | Store a video or sound of an imported deck (multipart `file`; mp4, m4v, mov, webm, mp3, m4a, wav or ogg, 100 MB) |
| `GET` | `/api/v1/workspaces/:wid/documents/:did/media/:fileId` | Read it through a deck of the workspace |

Fonts take the same checks as the web app's `POST /fonts`: the bytes must be a
font whose `fsType` permits embedding. The returned `url` is `/fonts/<id>`,
which anyone holding it can read, as `meta.fonts` needs. Design:
[`docs/design/slides/slides-fonts.md`](../../docs/design/slides/slides-fonts.md).

#### Files (blob documents)

| Method | Route | Description |
|--------|-------|-------------|
| `POST` | `/api/v1/workspaces/:wid/files` | Upload any file as a document (multipart `file`, optional `title`, optional `folderId`) |
| `GET` | `/api/v1/workspaces/:wid/files/:documentId` | Download a blob document's bytes |

Upload stores the blob and creates the document in one call (deleting the blob
if the row fails) and derives `type` from the stored extension — `.pdf` →
`pdf`, `png|jpg|jpeg|gif|webp` → `image`, everything else → `file`. Nothing is
parsed: an uploaded `.xlsx` is stored as bytes. Download reuses
`fileResponseHeaders()`, so the derived-`Content-Type` rule is shared with
`GET /documents/:id/file`. Caps: 100 MB; 25 MB for images.

`title` defaults to the whole filename, **extension included** — a blob
document is the file, and the title is the only copy of an extension that
`safeExtension` rejects (a `.c++` blob is stored under a bare uuid). `folderId`
is optional and goes through the same `assertSameWorkspace` check the web
create path uses; both it and the title are resolved *before* the blob is
stored, so a rejected value costs no upload.

#### Tabs

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/api/v1/workspaces/:wid/documents/:did/tabs` | List tabs (id, name, type) |
| `POST` | `/api/v1/workspaces/:wid/documents/:did/tabs` | Create a sheet tab (`{ name?, type? }`; name auto-uniqued, omitted → next `SheetN`) |
| `PATCH` | `/api/v1/workspaces/:wid/documents/:did/tabs/:tid` | Rename a tab (`{ name }`; 404 missing, 400 blank, 409 duplicate) |

#### Cells

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `.../tabs/:tid/cells` | Get all cells (optional `?range=A1:C10`) |
| `GET` | `.../tabs/:tid/cells/:sref` | Get single cell |
| `PUT` | `.../tabs/:tid/cells/:sref` | Set single cell (`{ value, formula }`) |
| `DELETE` | `.../tabs/:tid/cells/:sref` | Delete single cell |
| `PATCH` | `.../tabs/:tid/cells` | Batch update (`{ cells: { "A1": {...}, "B2": null } }`) |

A reference the engine cannot parse is a `400` naming it, on every verb
that takes one, and a `cells` body that is missing, `null` or not an
object is a `400` as well. Both used to reach Nest's default filter as a
`500` (#1030). References are validated before the Yorkie document is
opened, so a bad one in a batch rejects the whole batch rather than
leaving it half applied.

A batch **entry** may be the object above, `null` (delete), or the bare
value every CLI recipe passes: `{"A1": "Name"}` is `{"A1": {"value":
"Name"}}`, and a leading `=` makes it a formula, the rule `toCellPatch`
already applies to an imported CSV cell. That shorthand used to reach the
write loop unread — `"Name".value` is `undefined` — so the documented
happy path wrote an **empty** cell and reported it as updated. An entry
that is neither (a boolean, an array) is a `400` rather than the same
quiet blanking.

#### Rows and columns

| Method | Route | Description |
|--------|-------|-------------|
| `POST` | `.../tabs/:tid/clear` | Empty a range, keeping structure (`{ range: "A1:C10" }`) |
| `POST` | `.../tabs/:tid/insert` | Insert rows/columns (`{ axis, index, count }`) |
| `POST` | `.../tabs/:tid/delete` | Delete rows/columns (`{ axis, index, count }`) |
| `POST` | `.../tabs/:tid/move` | Move rows/columns (`{ axis, srcIndex, count, dstIndex }`) |

`axis` is `"row"` or `"column"` and all indices are 1-based. Insert/delete/move
run the same `@wafflebase/sheets` helpers the editor does, so formulas, merges,
styles, validations, anchors, comment threads and the index-keyed view state
(filter range, hidden rows/columns, freeze pane) follow the edit — including
other tabs' chart and pivot source ranges. Bodies are validated before the
Yorkie document is opened.

The mutation runs synchronously inside one `doc.update()` on dense CRDT axis
arrays, so every request is bounded by the grid and each verb additionally by
whatever costs it work, capped at `MaxAxisEntries` (10,000, matching the
editor's `MaxAxisCoverage`): an insert by the entries it *materializes*
(measured against the axis's current length, so the cap is cumulative), a move
by `count` (its cost is the spliced block, not the growth — an axis that
already spans the block grows by nothing), and a delete by the grid alone,
since it materializes nothing and splices without a spread.

Two deliberate differences from the editor: cached formula values are
**cleared, not recalculated** (the calculator is async and needs a live
`Sheet`, so `GET .../cells` reports `value: null` for formula cells until an
editor session recalculates), and a move that would split a merged range is
refused with `409` instead of silently doing nothing. Structural edits on a
pivot-output tab or a `datasource`/`lakehouse` tab return `400`.

See [`docs/design/rest-api.md`](../../docs/design/rest-api.md) §5.4.

#### Board

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `.../documents/:did/board/elements` | Compact element list: `id`, `kind` (sticky / section / shape / freeform / text / connector / image / group / …), plain `text`, `color`, `frame`, innermost `section`, `stamps`, ended-vote `votes`, `author` (not on an anonymous board) |
| `POST` | `.../documents/:did/board/stickies` | Add stickies: `[{ text, color?, x?, y? }]`, or `{ texts, color?, near?, columns? }` laid out as a grid in free space → `{ ids }` |
| `POST` | `.../documents/:did/board/sections` | Add a section: `{ title, elementIds?, layout?: 'grid', at?, columns?, frame?, color? }` — wraps the elements, grids then wraps them, or fills `frame` → `{ id, frame, members, moved }` |
| `PATCH` | `.../documents/:did/board/elements` | Batch move / resize `[{ id, x, y, w?, h? }]`; a moved section carries its members, glued connectors follow → `{ moved, carried }` |
| `POST` | `.../documents/:did/board/text` | Add a text box `{ text, x?, y?, w?, fontSize?, bold?, near?, side? }` → `{ id, frame }` |

What an agent clusters a brainstorm with, through the CLI's `board elements`
/ `add-stickies` / `add-section` / `move` / `add-text`. Elements are built by
`@wafflebase/board`'s own factories (its `node` entry, which is why the image
builds `packages/board`), so they are the elements the canvas makes, and each
request is one `doc.update` of granular writes rather than a whole-board
replace. A non-board document is a `400`; an unknown element id a `404`; a
locked section, or anything in one, a `409` on move. A board past 50,000
top-level elements, or with sections stacked so deep over its elements that
membership would cost more than 2,000,000 checks, is a `400`. See
[`docs/design/rest-api.md`](../../docs/design/rest-api.md) §5.10.

#### Forms

| Method | Route | Description |
|--------|-------|-------------|
| `GET` | `/api/v1/workspaces/:wid/forms/:did` | `FormStatus`: publication, link, `respondUrl`, pending/applied counts, `capacity` (`{ used, budget }`: the linked sheet's Yorkie size, recorded at link and after each apply, against 8,000,000 bytes; `null` until measured) |
| `GET` | `/api/v1/workspaces/:wid/forms/:did/definition` | The draft `FormDefinition` from the `form-<id>` Yorkie document, sanitized |
| `PUT` | `/api/v1/workspaces/:wid/forms/:did/definition` | Replace the draft with a `FormDefinition` (`400` names a bad path, including a regex `pattern` over 200 characters or a `theme.headerImage` that is not an image this backend serves for this workspace) → the definition as saved |
| `POST` | `/api/v1/workspaces/:wid/forms/:did/publish` | Snapshot the draft (needs a question); renames linked headers → `FormStatus` |
| `PUT` | `/api/v1/workspaces/:wid/forms/:did/live-settings` | `{ accepting?: boolean, closedMessage?: string, notify?: boolean, timeZone?: string \| null }` (at least one): change the live form now, without a publish or a version bump; each field goes into the published settings, `accepting` also into its column; `timeZone: null` clears it → `FormStatus`; `409 { code: 'not-published' }` before the first publish |
| `PUT` | `/api/v1/workspaces/:wid/forms/:did/accepting` | Alias of `live-settings`, kept for `{ accepting: boolean, closedMessage?: string }` callers |
| `POST` | `/api/v1/workspaces/:wid/forms/:did/link` | `{ sheetId? }`: add a "Form responses" tab to that sheet, or to a new "<title> (Responses)" sheet → `FormStatus` |
| `GET` | `/api/v1/workspaces/:wid/forms/:did/responses` | `?offset&limit` (≤1000) → `FormResponsesPage` read from the linked tab, with each row's sheet row id in `rowIds` (parallel to `rows`; empty when unlinked) |
| `GET` | `/api/v1/public/forms/:publicId` | Optional session. `PublicFormView`; `401 { code: 'sign-in-required' }` for a `members` form without a session, `404` for a non-member |
| `POST` | `/api/v1/public/forms/:publicId/responses` | Optional session. `FormSubmitRequest` → `202 { accepted, seq }`; `413`, `422 { errors }`, `409 { code: 'closed' \| 'already-responded' }`, `409 { code: 'form-updated', version }` when the optional `version` is stale (checked before validation), `429` (per form: 10/min per member, 60/min per IP for anonymous respondents) |

Accepted responses queue in the `FormSubmission` inbox. Every 3 s
`FormMaterializerService` writes them to the linked tab, with one Yorkie
write per sheet (`FORMS_MATERIALIZER_ENABLED`). The Timestamp column is written in the
form's `settings.timeZone` (header `Timestamp`), or in UTC (header
`Timestamp (UTC)`). With `settings.notify`, each accepted response notifies
the form's author in-app (`form_response`, one folded row per form). See
[`docs/design/rest-api.md`](../../docs/design/rest-api.md) §5.11 and
[`docs/design/forms/forms.md`](../../docs/design/forms/forms.md).

## Auth Flow

```
1. Frontend links to GET /auth/github
2. GitHubAuthGuard mints an OAuth `state` and attaches it as __oauthState:
   a double-submit pair for the browser (secret in the
   `__Host-wafflebase_oauth_state` cookie, its SHA-256 sent as
   `web.<hash>`), or
   a CliAuthStore token for `?mode=cli` (or `?mode=desktop`, `?mode=mobile`), paired
   with a secret in the
   `__Host-wafflebase_cli_state` cookie so the CLI state is bound to
   this browser too
3. Passport redirects to GitHub OAuth consent screen, carrying `state`
4. GitHub redirects to GET /auth/github/callback
5. GitHubStrategy validates profile, calls UserService.findOrCreateUser()
6. The callback requires `state`: the browser's must match its cookie
   (cleared on use), a CLI token must match its own
   `__Host-wafflebase_cli_state` cookie before it is consumed and
   redirected to the loopback port (`cli`, `desktop`) or to
   `wafflebase://auth/callback` (`mobile`). A stateless or mismatched callback
   issues no session and returns the browser to
   FRONTEND_URL/login?error=oauth_state
7. AuthService signs access and refresh JWTs with { sub, username, email, photo }
8. Tokens are set as httpOnly cookies (`wafflebase_session`, `wafflebase_refresh`)
9. Response redirects to FRONTEND_URL
10. Frontend calls GET /auth/me on subsequent loads to verify session
11. If access token expires, frontend calls POST /auth/refresh and retries once
```

A CLI login (`GET /auth/github?mode=cli&port=…`) is unauthenticated and
takes its redirect target off the query string, so `CliLoginConfirmMiddleware`
answers it with a confirmation page first; only the click through it
(which carries the `__Host-wafflebase_cli_confirm` cookie secret back as
`?confirm=`) reaches the guard. Design:
[`docs/design/backend.md`](../../docs/design/backend.md).

The desktop app's sign-in (`?mode=desktop`) is the same loopback flow with
the page worded for the app; the code it ends in redeems only at
`POST /auth/desktop/session`, which the app's bundled handoff page posts from
its webview to get the session cookies there. Design:
[`docs/design/desktop-app.md`](../../docs/design/desktop-app.md) §3.

The iOS app's sign-in (`?mode=mobile&nonce=…&challenge=…`, no port) is off
unless the deployment sets `WAFFLEBASE_MOBILE_SIGNIN=true`. Once on, it is the
desktop flow with one difference: the callback redirects to the app's URL
scheme, `wafflebase://auth/callback?code=…&state=<nonce>` (or `?error=…`),
instead of a loopback port. Any app can register that scheme (RFC 8252 §7.1),
so the start is refused without both the nonce and the PKCE challenge; an
intercepted code is useless without the verifier only the app holds. Its
code redeems at `POST /auth/desktop/session` like a desktop one — the iOS
webview's origin is `tauri://localhost` too — and is refused at
`POST /auth/cli/exchange`. A start the browser reports as anything but `none`
(the app opening it) or `same-origin` (the consent page's Continue click) is
refused, so a sibling subdomain cannot start one either.

## Database Schema

Key models managed by Prisma:

**User** — authenticated users (auto-created on first GitHub login)

| Column | Type | Notes |
|--------|------|-------|
| `id` | Int (PK) | Auto-increment |
| `authProvider` | String | `"github"` or `"google"` — where the row came from, not a constraint on later sign-ins (`findOrCreateUser` matches on email alone) |
| `username` | String | |
| `email` | String | Unique |
| `photo` | String? | Profile photo URL |

**Document** — a document of any type (sheet / doc / slides / note / board / pdf / image / file)

`type` is a **viewer-routing key** — "which viewer or editor opens this" — not
a file format. `pdf` and `image` are blobs with dedicated viewers; `file` is a
blob with none (see
[`docs/design/generic-file-upload.md`](../../docs/design/generic-file-upload.md)).

| Column | Type | Notes |
|--------|------|-------|
| `id` | String (PK) | UUID |
| `title` | String | |
| `type` | String | Document type, default `"sheet"` (sheet/doc/slides/note/board/pdf/image/file) |
| `fileId` | String? | Blob storage key for the blob-backed types (pdf/image/file) |
| `fileSize` | Int? | Blob size in bytes; null for the CRDT types |
| `mimeType` | String? | Client-reported blob MIME. Display data only — never a serving or access decision |
| `authorID` | Int? | FK to User |
| `workspaceId` | String | FK to Workspace (CASCADE) |
| `folderId` | String? | FK to Folder (`SetNull`); null = workspace root |
| `deletedAt` | DateTime? | Null while live; set when moved to the trash. `@@index([workspaceId, deletedAt])` |
| `createdAt` | DateTime | Auto-set |
| `updatedAt` | DateTime | Last-modified ordering, fed by the Yorkie event webhook |

**ApiKey** — workspace-scoped API keys for external access

| Column | Type | Notes |
|--------|------|-------|
| `id` | String (PK) | UUID |
| `name` | String | Human-readable label |
| `prefix` | String | First 8 chars of raw key |
| `hashedKey` | String | Unique, SHA-256 of full key |
| `workspaceId` | String | FK to Workspace (CASCADE) |
| `createdBy` | Int | FK to User |
| `scopes` | String[] | Default `["read", "write"]` |
| `lastUsedAt` | DateTime? | Updated on each auth |
| `expiresAt` | DateTime? | Optional expiration |
| `revokedAt` | DateTime? | Soft-revoke timestamp |
| `createdAt` | DateTime | Auto-set |

**Notification** — one in-app notification addressed at one user

| Column | Type | Notes |
|--------|------|-------|
| `id` | String (PK) | UUID |
| `type` | String | `comment_mention` / `comment_reply` / `thread_resolved` / `workspace_member_joined` / `template_approved` / `template_rejected` / `template_removed` / `template_needs_review` / `template_review_queued` / `chat_mention` / `chat_thread_reply` / `chat_dm` (channel id in `threadId`, message id in `commentId`) / `webhook_failing` / `webhook_disabled` (webhook id in `threadId`, no `documentId`) |
| `recipientId` | Int | FK to User (`Cascade`) |
| `actorId` | Int? | FK to User (`SetNull`) — the notification outlives a deleted actor |
| `workspaceId` | String | FK to Workspace (`Cascade`) |
| `documentId` | String? | FK to Document (`Cascade`) — a deleted document leaves no dead link |
| `threadId` / `commentId` | String? | Opaque CRDT identifiers; no FK, never resolved server-side |
| `dedupeKey` | String? | Comment id (required for mention/reply), or `<threadId>:resolved`. `@@unique([recipientId, type, dedupeKey])`, so a retried report creates no second row. Null for joins, which Postgres treats as distinct |
| `preview` | String? | Plain-text excerpt, ≤200 chars; control characters collapsed to spaces, zero-width and bidi characters removed |
| `readAt` | DateTime? | Null while unread |
| `createdAt` | DateTime | Auto-set. `@@index([recipientId, createdAt])` covers the list; `@@index([recipientId, readAt])` covers the unread badge, which would otherwise scan every row the recipient has ever received |

**TemplateListing** — a document published as a template

| Column | Type | Notes |
|--------|------|-------|
| `id` | String (PK) | UUID. For an `unlisted` listing this *is* the capability — 122 bits, same as a share token |
| `documentId` | String | Unique FK to Document (`Cascade`) — one listing per document, so publish is an upsert and a deleted document leaves no dead card |
| `workspaceId` | String | Publishing workspace, FK (`Cascade`). Denormalized so the workspace-tier query needs no join |
| `createdBy` | Int | FK to User |
| `shareLinkId` | String? | Unique FK to ShareLink (`SetNull`) — the non-expiring `viewer` link backing the preview |
| `title` / `description` / `category` / `tags` | | Gallery metadata; `title` seeds from the document title but is independently editable |
| `thumbnailId` | String? | Key in the image bucket, served by the unauthenticated `GET /images/:id` |
| `visibility` | String | `unlisted` / `workspace` / `public`. The *effective* tier; only an approval writes `public` |
| `status` | String | `listed` / `pending` / `rejected` / `removed`. The review state, moved on its own so submitting changes nothing a viewer can observe |
| `submittedAt` / `reviewedAt` / `reviewedBy` / `reviewNote` | | When it was submitted, and who decided what. `reviewNote` is the reason the publisher is notified with |
| `useCount` | Int | Incremented per successful use. A counter, not a ledger — a failed increment never fails the request |
| `licensedAt` | DateTime? | The publisher's grant that others may copy and modify. Required before `public` |
| `originId` | String? | The publisher's original, once `documentId` points at the frozen copy a public listing is promoted to |
| `publishedAt` / `createdAt` / `updatedAt` | DateTime | `@@index([visibility, status, useCount])` covers the public browse query; `@@index([workspaceId, visibility])` the workspace one |

**ChatChannel** — a public or private channel, or a DM

| Column | Type | Notes |
|--------|------|-------|
| `id` | String (PK) | UUID |
| `workspaceId` | String | FK to Workspace (`Cascade`) — a workspace takes its whole chat with it |
| `kind` | String | `public` / `private` / `dm` |
| `name` | String? | Null for a DM, which is labelled by its members. `@@unique([workspaceId, name])` |
| `topic` | String? | |
| `createdBy` | Int? | Creator; with workspace owners, the only one who may rename or archive |
| `archivedAt` | DateTime? | Set = read-only |
| `lastSeq` | BigInt | Last allocated message `seq`, bumped under the row lock |
| `dmKey` | String? | Unique; DM only, `<workspaceId>:<sorted member ids>`, so concurrent opens land in one channel |
| `defaultKey` | String? | Unique; the workspace id on its default channel (#general), null elsewhere. Created with the workspace, joined on invite accept, cannot be left or archived |
| `lastMessageAt` | DateTime? | Recency ordering (the DM list sorts by it) |
| `createdAt` | DateTime | Auto-set |

**ChatChannelMember** — one user's membership and read position

| Column | Type | Notes |
|--------|------|-------|
| `channelId` / `userId` | | Composite PK; both FKs `Cascade`. Removing a workspace member drops their rows in the same transaction |
| `lastReadSeq` | BigInt | Unread = top-level messages above it. Starts at the channel tail on join or invite |
| `joinedAt` | DateTime | Auto-set |

**ChatMessage** — a message or thread reply

| Column | Type | Notes |
|--------|------|-------|
| `id` | String (PK) | UUID |
| `channelId` | String | FK to ChatChannel (`Cascade`) |
| `seq` | BigInt | Per-channel monotonic; `@@unique([channelId, seq])`. The pagination and catch-up cursor |
| `authorId` | Int? | FK to User (`SetNull`) — a message survives its author |
| `apiKeyId` | String? | Reserved for posts made with an API key (P3) |
| `clientId` | String? | The poster's own id for a send; `@@unique([channelId, authorId, clientId])` makes a retry return the first copy |
| `body` | String | Plain text, mentions as canonical `@[username](userId)`. Cleared on soft delete |
| `threadRootId` | String? | Null = top-level |
| `alsoInChannel` | Boolean | A reply also shown in the channel flow |
| `replyCount` / `lastReplyAt` | | Thread summary on the root |
| `editedAt` / `deletedAt` | DateTime? | Soft delete keeps the row so `seq` stays gap-free and a root keeps its replies |
| `createdAt` | DateTime | Auto-set |

**ChatDocumentRef** — a document a message links to

| Column | Type | Notes |
|--------|------|-------|
| `messageId` / `documentId` | | Composite PK; both FKs `Cascade`, so a deleted message or document leaves no ref |
| `channelId` | String | The message's channel, denormalized (no FK) so the Files list reads `@@index([channelId, createdAt])` alone |
| `anchor` | Json? | The parsed `?at=` anchor (sheet axis ids / doc block / slide, plus a display `label`), null for a document-level link or one that did not parse |
| `createdAt` | DateTime | When it was first shared; an edit that keeps the link keeps it |

## Module Structure

```
src/
├── main.ts                    # Bootstrap: cookie-parser, CORS, listen
├── app.module.ts              # Root module (ConfigModule, AuthModule, DocumentModule)
├── auth/
│   ├── auth.module.ts         # JwtModule config, strategies, controller
│   ├── auth.controller.ts     # OAuth + session endpoints
│   ├── auth.service.ts        # JWT token creation
│   ├── github.strategy.ts     # Passport GitHub OAuth2 strategy
│   ├── github-auth.guard.ts   # Mints the OAuth `state` (web + CLI)
│   ├── oauth-state.ts         # Browser double-submit state cookie
│   ├── cli-auth.store.ts      # CLI login state/code store
│   ├── cli-login-confirm.middleware.ts # Consent gate for ?mode=cli|desktop
│   ├── jwt.strategy.ts        # Passport JWT-from-cookie strategy
│   └── jwt-auth.guard.ts      # Route guard
├── user/
│   ├── user.module.ts
│   └── user.service.ts        # User CRUD + findOrCreateUser
├── document/
│   ├── document.module.ts
│   ├── document.controller.ts # Document REST endpoints
│   └── document.service.ts    # Document CRUD
├── api-key/
│   ├── api-key.module.ts      # API key management module
│   ├── api-key.service.ts     # Key generation, hashing, validation
│   ├── api-key.controller.ts  # CRUD endpoints for API keys
│   ├── api-key.strategy.ts    # Passport custom strategy for wfb_ tokens
│   ├── api-key-auth.guard.ts  # AuthGuard('api-key')
│   └── combined-auth.guard.ts # Routes to JWT or API key guard
├── yorkie/
│   ├── yorkie.module.ts       # Global Yorkie client module
│   ├── yorkie.service.ts      # withDocument(id, cb) pattern
│   └── yorkie.types.ts        # SpreadsheetDocument, Worksheet, TabMeta
├── api/v1/
│   ├── api-v1.module.ts       # REST API v1 module
│   ├── documents.controller.ts # Document CRUD via API
│   ├── tabs.controller.ts     # Tab listing via Yorkie
│   ├── cells.controller.ts    # Cell CRUD via Yorkie
│   ├── files.controller.ts    # Blob document upload/download (any file)
│   ├── workspace-scope.guard.ts # Workspace access verification
│   └── api-key-write-scope.guard.ts # `write` scope on mutating routes
├── workspace/                 # Workspaces + members + sharing roles
├── folder/                    # Workspace folder tree (folder.md / workspace-folders.md)
├── share-link/                # URL-based token sharing (sharing.md)
├── template/                  # Template gallery: publish + use (template-gallery.md)
├── datasource/                # External PostgreSQL/MySQL/BigQuery datasources
├── file/                      # Blob storage for static file types (pdf)
├── image/                     # Image document type upload/serve (image-viewer.md)
├── analytics/                 # View-event Kafka producer + StarRocks reader (share-link-analytics.md)
├── notification/              # In-app notifications: REST + SSE, in-process hub (notifications.md)
├── push/                      # iOS device registration + APNs sender (HTTP/2, ES256 token auth)
├── share/                     # iOS share extension: wfs_ share tokens + /share routes (ios-share-extension.md)
├── audit/                     # Audit log: recording, reading, CSV, retention (audit-log.md)
├── webhook/                   # Workspace webhooks: outbox, delivery worker, management (webhooks.md)
├── chat/                      # Workspace chat: channels, DMs, messages, LISTEN/NOTIFY bus + SSE hub (chat.md)
├── user-doc-styles/           # Per-user default docs named styles
├── health/                    # Health-check endpoint
└── database/
    └── prisma.service.ts      # Prisma client lifecycle
```

## Further Reading

See [/docs/design/backend.md](../../docs/design/backend.md) for the full design document covering the auth system, security model, and API details.
