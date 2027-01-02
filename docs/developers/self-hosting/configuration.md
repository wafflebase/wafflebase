# Configuration

> Documentation index: https://wafflebase.io/docs/llms.txt

Every environment variable a Wafflebase deployment reads, grouped by feature.

**Conventions.** Backend variables go in `packages/backend/.env` or the container environment and are read when the process starts. Frontend `VITE_*` variables are compiled into the bundle when you build it; setting them on the server that serves the files does nothing. The backend does not validate its configuration as a whole at boot. Only a missing `JWT_SECRET` or an invalid `AUDIT_LOG_RETENTION_DAYS` stops startup; most other values fail when the feature that reads them first runs.

## Backend: required

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `DATABASE_URL` | Yes | none | PostgreSQL connection string |
| `JWT_SECRET` | Yes | none | Signs access tokens and Yorkie auth tokens, and refresh tokens unless `JWT_REFRESH_SECRET` is set. Missing, the backend exits with `JWT_SECRET is required` |
| `GITHUB_CLIENT_ID` | For GitHub sign-in | none | GitHub OAuth app client ID. Without it and the secret, GitHub sign-in is off |
| `GITHUB_CLIENT_SECRET` | For GitHub sign-in | none | GitHub OAuth app client secret |
| `GITHUB_CALLBACK_URL` | For GitHub sign-in | none | `https://<backend>/auth/github/callback`. Its scheme also decides whether cookies are `Secure`; see [Serve sign-in over HTTPS](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#serve-sign-in-over-https) |
| `FRONTEND_URL` | Yes | none | Frontend public origin. The CORS origin and the post-login redirect target |

## Backend: password accounts

For an instance with no OAuth app. See [Sign in with a password](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#sign-in-with-a-password).

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `LOCAL_LOGIN_ENABLED` | No | off | `true` turns on email and password accounts |
| `LOCAL_ADMIN_EMAIL` | No | none | Email of the first account, created at startup if nobody has that address |
| `LOCAL_ADMIN_PASSWORD` | With `LOCAL_ADMIN_EMAIL` | none | Its first password, 10 characters or more. Changing it later does not change the account's password |

## Backend: server and runtime

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `PORT` | No | `3000` | HTTP port |
| `NODE_ENV` | No | unset; `production` in the image | `production` removes the MinIO storage defaults and is the last fallback for `Secure` cookies |
| `LOG_LEVEL` | No | `info` | Pino log level |
| `BACKEND_TRUST_PROXY` | No | `0` | Number of proxy hops to trust for the client IP. Set `1` behind one TLS proxy |
| `BACKEND_JSON_BODY_LIMIT` | No | `25mb` | Request body limit for JSON, form, and text bodies. Raise it if large imports with inline images are rejected |
| `WAFFLEBASE_API_ORIGIN` | No | origin of `GITHUB_CALLBACK_URL` | The backend's public origin, for a deployment that does not set `PUBLIC_API_URL` |
| `PDF_FONT_DIR` | No | `packages/backend/.pdf-fonts`; `/app/.pdf-fonts` in the image | Where the Korean fonts for server-side PDF export are. The image contains them. Outside it, run `pnpm --filter @wafflebase/backend fonts:pdf` once |
| `PUBLIC_API_URL` | No | `WAFFLEBASE_API_ORIGIN` | The backend's public URL, without a trailing slash. Names the [MCP server](https://wafflebase.io/docs/developers/mcp.md) (`<url>/mcp`), the OAuth issuer that agents connect to, and PDF download links. Set it explicitly in production, to the same origin as `VITE_BACKEND_API_URL` |

::: danger
Set `BACKEND_TRUST_PROXY` only when a proxy really is in front. At `0` behind a proxy, every request shares one rate-limit bucket. Above `0` with no proxy, clients can spoof `X-Forwarded-For` and evade rate limits.
:::

## Backend: sessions and cookies

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `JWT_REFRESH_SECRET` | No | `JWT_SECRET` | Signs refresh tokens. Set an independent value |
| `JWT_ACCESS_EXPIRES_IN` | No | `1h` | Access token lifetime |
| `JWT_REFRESH_EXPIRES_IN` | No | `7d` | Refresh token lifetime |
| `JWT_ACCESS_COOKIE_MAX_AGE_MS` | No | `3600000` | Access cookie lifetime. Keep it consistent with the token lifetime |
| `JWT_REFRESH_COOKIE_MAX_AGE_MS` | No | `604800000` | Refresh cookie lifetime |
| `COOKIE_SECURE` | No | derived | `true`/`1` or `false`/`0` forces `Secure` cookies on or off. Unset, it follows the scheme of `GITHUB_CALLBACK_URL`, then `NODE_ENV=production` |
| `WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN` | No | accepted | `false` stops accepting sign-in from the Windows build of the desktop app (`http://tauri.localhost`), which isn't released yet. Anything else keeps it. See [Allow desktop app sign-in](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#allow-desktop-app-sign-in) |
| `WAFFLEBASE_MOBILE_SIGNIN` | To use the iOS app | off | Only `true` (any case, surrounding spaces ignored) turns on sign-in from the [iPhone and iPad app](https://wafflebase.io/docs/start/ios.md). Anything else, unset included, leaves it off. Also needs an https server, as CLI sign-in does. Turning it on accepts a client-impersonation risk; read [Allow sign-in from the iOS app](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#allow-sign-in-from-the-ios-app) |

## Backend: GitHub Enterprise

Set all four to sign in against a GitHub Enterprise Server instance. Unset, sign-in uses github.com. See [Use GitHub Enterprise](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#use-github-enterprise).

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `GITHUB_AUTHORIZATION_URL` | No | github.com | `https://<host>/login/oauth/authorize` |
| `GITHUB_TOKEN_URL` | No | github.com | `https://<host>/login/oauth/access_token` |
| `GITHUB_USER_PROFILE_URL` | No | github.com | `https://<host>/api/v3/user` |
| `GITHUB_USER_EMAIL_URL` | No | github.com | `https://<host>/api/v3/user/emails` |

## Backend: Google sign-in

Set all three to show **Continue with Google**. With any one missing, Google sign-in is off and the backend logs which variable is missing. See [Set up Google sign-in](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#set-up-google-sign-in).

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `GOOGLE_CLIENT_ID` | No | none | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | No | none | Google OAuth client secret |
| `GOOGLE_CALLBACK_URL` | No | none | `https://<backend>/auth/google/callback`. Required, unlike GitHub's |

## Backend: Sign in with Apple

Set all five, with an `https://` callback URL, to show **Continue with Apple**. Otherwise `/auth/apple` answers `404`, and a partial or `http://` setup logs `Sign in with Apple is disabled:` with what is wrong. See [Set up Sign in with Apple](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#set-up-sign-in-with-apple).

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `APPLE_SIGNIN_CLIENT_ID` | No | none | Identifier of your Apple Services ID |
| `APPLE_SIGNIN_TEAM_ID` | No | none | Your Apple developer team ID |
| `APPLE_SIGNIN_KEY_ID` | No | none | Key ID of your Sign in with Apple key |
| `APPLE_SIGNIN_PRIVATE_KEY` | No | none | PEM text of the `.p8` key. Literal `\n`s are accepted for one-line env files |
| `APPLE_SIGNIN_CALLBACK_URL` | No | none | `https://<backend>/auth/apple/callback`, registered as a return URL on the Services ID. Must be `https://` |

Each Apple sign-in keeps Apple's refresh token, encrypted with `WAFFLEBASE_SECRETS_ENCRYPTION_KEY` (or `DATASOURCE_ENCRYPTION_KEY`), so deleting the account can revoke the sign-in at Apple. With neither key set, nothing is kept, deletion cannot revoke it, and each Apple sign-in logs a warning.

## Backend: OpenID Connect

Set the first four to show **Continue with** your provider's name. Otherwise `/auth/oidc` answers `404`, and a partial setup logs `OIDC sign-in is disabled:` with what is wrong. See [Set up single sign-on](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#set-up-single-sign-on-with-openid-connect).

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `OIDC_ISSUER` | No | none | Issuer URL, exactly as the provider reports it. Must be `https://`, except on `localhost` |
| `OIDC_CLIENT_ID` | No | none | Client ID |
| `OIDC_CLIENT_SECRET` | No | none | Client secret |
| `OIDC_CALLBACK_URL` | No | none | `https://<backend>/auth/oidc/callback`, registered with the provider |
| `OIDC_PROVIDER_NAME` | No | `SSO` | Name on the sign-in button |
| `OIDC_SCOPES` | No | `openid email profile` | Scopes to ask for. `openid` is always added |
| `OIDC_TRUST_EMAIL` | No | off | `true` accepts an email the provider sends without saying whether it is verified. Needed for Microsoft Entra ID. Unsafe if people can choose their own address |

## Backend: sign-up limits

Setting either one limits who can create an account. An invalid value stops the backend from starting. See [Limit who can sign up](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#limit-who-can-sign-up).

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `SIGNUP_MODE` | No | `open` | `invite` requires a working workspace invite link for a new account |
| `SIGNUP_ALLOWED_DOMAINS` | No | none | Comma-separated email domains, matched exactly, whose verified addresses can create an account without an invite |

## Backend: Yorkie

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `YORKIE_RPC_ADDR` | No | `http://localhost:8080` | Yorkie address the backend uses. Browsers use `VITE_YORKIE_RPC_ADDR` instead |
| `YORKIE_PUBLIC_KEY` | No | none | Yorkie project public key for the backend's client |
| `YORKIE_SECRET_KEY` | For production | none | Yorkie project secret key. Verifies the auth and event webhooks, and shows who is editing in the documents list. Without it, both webhooks are refused |
| `YORKIE_WEBHOOK_SIGNING_KEY` | If your Yorkie project has one | `YORKIE_SECRET_KEY` | The project's webhook signing key. Newer Yorkie versions sign webhooks with it. If it is missing there, every document fails to open |
| `YORKIE_TOKEN_EXPIRES_IN` | No | `10m` | Lifetime of the token browsers present to the Yorkie auth webhook |
| `YORKIE_AUTH_WEBHOOK_ENFORCE` | No | unset (enforce) | Only `false` (any case) selects shadow mode, which logs decisions but allows every request. The public template gallery requires the literal `true` |

## Backend: blob storage

Two buckets with independent settings. Outside production each value falls back to the local MinIO container (`http://localhost:9000`, region `us-east-1`, keys `minioadmin`). With `NODE_ENV=production` there are no fallbacks. See [Set up blob storage](https://wafflebase.io/docs/developers/self-hosting/deploy.md#set-up-blob-storage).

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `FILE_STORAGE_ENDPOINT` | In production | MinIO | S3 endpoint for uploaded files, PDFs, and image documents |
| `FILE_STORAGE_BUCKET` | In production | `wafflebase-files` | Bucket name |
| `FILE_STORAGE_REGION` | In production | `us-east-1` | Region |
| `FILE_STORAGE_ACCESS_KEY` | In production | `minioadmin` | Access key |
| `FILE_STORAGE_SECRET_KEY` | In production | `minioadmin` | Secret key |
| `FILE_STORAGE_PREFIX` | No | empty | Object-key prefix inside a shared bucket. Surrounding `/` are trimmed. Do not change it after the first upload |
| `IMAGE_STORAGE_ENDPOINT` | In production | MinIO | S3 endpoint for images embedded in sheets, docs, slides, and boards |
| `IMAGE_STORAGE_BUCKET` | In production | `wafflebase-images` | Bucket name |
| `IMAGE_STORAGE_REGION` | In production | `us-east-1` | Region |
| `IMAGE_STORAGE_ACCESS_KEY` | In production | `minioadmin` | Access key |
| `IMAGE_STORAGE_SECRET_KEY` | In production | `minioadmin` | Secret key |
| `IMAGE_STORAGE_PREFIX` | No | empty | Object-key prefix, as above |

## Backend: datasources and lakehouse

Out-of-range integers are clamped to the nearest bound and non-integers keep the default; both log a warning at startup. An invalid memory limit falls back to `512MB` without a warning.

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `DATASOURCE_ENCRYPTION_KEY` | To use datasources | none | 64 hex characters (`openssl rand -hex 32`). Encrypts stored database and lakehouse credentials. Changing it makes stored credentials unreadable |
| `LAKEHOUSE_ALLOWED_ENDPOINTS` | No | empty | Comma-separated exact HTTP(S) origins allowed as custom S3, Azure, or GCS endpoints and Iceberg REST catalogs. Empty allows none |
| `LAKEHOUSE_QUERY_TIMEOUT_MS` | No | `30000` | Query timeout, `100`–`300000` |
| `LAKEHOUSE_DUCKDB_MEMORY_LIMIT` | No | `512MB` | Integer followed by `KB`, `MB`, or `GB` |
| `LAKEHOUSE_DUCKDB_THREADS` | No | `2` | `1`–`32` |
| `LAKEHOUSE_DUCKDB_POOL_SIZE` | No | `2` | `1`–`8`. Operations still run one at a time |
| `LAKEHOUSE_DUCKDB_MAX_PENDING` | No | `64` | Queued operations, `1`–`1000` |
| `LAKEHOUSE_DUCKDB_EXTENSION_DIR` | No | `~/.duckdb`; `/app/.duckdb-extensions` in the image | Where DuckDB loads extensions from |
| `LAKEHOUSE_ALLOW_LOCAL_PATHS` | No | `false` | `true` lets lakehouse tables read the server's own filesystem |
| `LAKEHOUSE_LOCAL_ROOT` | With local paths | none | The only directory local paths may point into |

## Backend: audit log

The [audit log](https://wafflebase.io/docs/collaborate/audit-log.md) is always on.

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `AUDIT_LOG_RETENTION_DAYS` | No | `365` | How many days an event is kept, `1`–`36500`. Older events are deleted at startup and hourly. The backend does not start with any other value |

If an event cannot be saved after the change it describes went through, the backend logs an error that starts with `audit row lost`. Watch for it if you rely on the log.

People listed in `WAFFLEBASE_ADMIN_IDS` can read events that belong to no workspace, such as a deleted workspace, from `GET /admin/audit-log` while signed in. There is no page for it.

## Backend: webhooks

Webhooks stay off until `WAFFLEBASE_WEBHOOKS_ENABLED` is `true`. See [Webhooks](https://wafflebase.io/docs/developers/webhooks.md) for the owner side.

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `WAFFLEBASE_WEBHOOKS_ENABLED` | To use webhooks | off | Only the exact value `true` turns webhooks on. Off, nothing is recorded or sent and owners see a muted **Webhooks** section |
| `WAFFLEBASE_SECRETS_ENCRYPTION_KEY` | With webhooks, unless `DATASOURCE_ENCRYPTION_KEY` is set | `DATASOURCE_ENCRYPTION_KEY` | 64 hex characters (`openssl rand -hex 32`). Encrypts webhook signing secrets and [Apple refresh tokens](#backend-sign-in-with-apple). Changing it makes existing webhooks unable to sign; delete and re-create them |
| `WAFFLEBASE_WEBHOOK_ALLOWED_CIDRS` | No | empty | Comma-separated exact CIDRs, such as `10.0.4.0/24`, that webhooks may reach although they are private addresses. Entries that do not parse are ignored |
| `WAFFLEBASE_WEBHOOK_ALLOW_HTTP` | No | off | Only the exact value `true` allows `http://` endpoints |
| `WAFFLEBASE_WEBHOOK_QUIET_MS` | No | `60000` | `document.content_updated` is sent once a document has had no edits for this long |
| `WAFFLEBASE_WEBHOOK_MAX_WAIT_MS` | No | `300000` | …or at most this long after the first edit, while editing continues |

`url` in payloads comes from `FRONTEND_URL`. `api_url` comes from `PUBLIC_API_URL`, falling back to `WAFFLEBASE_API_ORIGIN` and then to the origin of `GITHUB_CALLBACK_URL`.

## Backend: templates

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `WAFFLEBASE_ADMIN_IDS` | For the public gallery and the App Store | empty | Comma-separated user IDs of your admins. They approve public templates at `/admin/templates`, review reported chat messages and comments at `/admin/reports`, are notified of each, and [suspend accounts](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#suspend-an-account) at `/admin/accounts`. All three pages are in the account menu. Empty means nobody: the public gallery stays closed and every report logs an error. Entries that are not positive integers are ignored. Replaces `WAFFLEBASE_TEMPLATE_REVIEWER_IDS` and `WAFFLEBASE_MODERATOR_IDS`, which are no longer read |

## Backend: chat and push notifications

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `CHAT_LISTEN_DATABASE_URL` | Behind a transaction-mode pooler | `DATABASE_URL` | PostgreSQL connection that carries live chat messages, reactions, presence, and bell updates between backend replicas. Point it at PostgreSQL directly when `DATABASE_URL` goes through a transaction-mode pooler such as PgBouncer, which silently drops these updates |
| `WAFFLEBASE_CHAT_UNFURL_ENABLED` | No | off | Set to `true` to show previews of external links in chat. The server fetches each linked page, up to three per message |
| `WAFFLEBASE_CHAT_UNFURL_ALLOW_HTTP` | No | off | Set to `true` to also preview `http://` links |
| `APNS_KEY_ID` | For iOS push | none | Key ID of your Apple Push Notification service auth key |
| `APNS_TEAM_ID` | For iOS push | none | Your Apple developer team ID |
| `APNS_PRIVATE_KEY` | For iOS push | none | PEM text of the `.p8` key. Literal `\n`s are accepted for one-line env files |
| `APNS_TOPIC` | No | `io.wafflebase.app` | Bundle ID of the iOS app that pushes are addressed to |

Set all three of `APNS_KEY_ID`, `APNS_TEAM_ID`, and `APNS_PRIVATE_KEY` to send push notifications to the iOS app. With any of them unset, nothing is pushed and the boot log says so once. The in-app bell works either way.

::: info
The App Store build of the [iOS app](https://wafflebase.io/docs/start/ios.md) gives its push token only to `https://wafflebase.io`, so a self-hosted server never receives one. These variables matter only if you build and sign the app yourself, with your server's origin in `WAFFLEBASE_PUSH_ORIGINS` at build time.
:::

## Backend: view analytics {#backend-share-link-analytics}

Set the Kafka brokers and the StarRocks DSN to turn view counts on. The brokers turn on recording views; the DSN turns on showing them. Without the DSN, the **Overview** tab of **Analytics** and per-document analytics have no view counts. The other tabs read PostgreSQL and always work.

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `WAFFLEBASE_KAFKA_ADDRESSES` | No | none | Comma-separated Kafka brokers for view events. Unset, no views are recorded |
| `WAFFLEBASE_KAFKA_TOPIC` | No | `wafflebase-view-events` | Kafka topic for view events |
| `WAFFLEBASE_STARROCKS_DSN` | No | none | `user:pass@tcp(host:port)/db` for the analytics warehouse. Unset, no view counts are shown |
| `ANALYTICS_PSEUDONYM_KEY` | No | `JWT_SECRET` | Key that replaces member IDs with pseudonyms in view events. It must be at least 32 characters, or members' views are not recorded. Changing it counts every member as a new visitor |

## Backend: error tracking

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `SENTRY_DSN` | No | none | Your Sentry project DSN. Unset, nothing is reported |
| `SENTRY_ENVIRONMENT` | No | `NODE_ENV` | `environment` tag on every event |
| `SENTRY_RELEASE` | No | backend package version | `release` tag on every event |
| `SENTRY_TRACES_SAMPLE_RATE` | No | `0.1` | Trace sampling rate, `0`–`1`. Invalid values use `0.1` |

## Backend: demo reset

Restores chosen documents to a pinned version once a day. Unset, no timer runs.

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `WAFFLEBASE_DEMO_RESET_TARGETS` | No | none | Comma-separated `<shareToken>:<revisionId>` pairs. An entry without `:<revisionId>` is not reset; its recent versions with the label below are logged at startup so you can pick an ID. Editor share tokens are write credentials, so set this from a secret |
| `WAFFLEBASE_DEMO_RESET_LABEL` | No | `demo-golden` | Version name the startup listing filters on |
| `WAFFLEBASE_DEMO_RESET_HOUR_UTC` | No | `15` | Hour of day (UTC, `0`–`23`) the reset runs. Invalid values use `15` |

## Frontend: build-time variables

Supply these when you run `pnpm frontend build`. See [Build the frontend](https://wafflebase.io/docs/developers/self-hosting/deploy.md#build-the-frontend) for where to put them.

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `VITE_BACKEND_API_URL` | Yes | `http://localhost:3000` | Public origin of the backend |
| `VITE_YORKIE_RPC_ADDR` | Yes | `http://localhost:8080` | Address browsers reach Yorkie at |
| `VITE_YORKIE_PUBLIC_KEY` | If your Yorkie project has one | empty | Yorkie project public key. Not a secret |
| `VITE_SAME_ORIGIN` | No | off | `true` ignores the three addresses above and reads them from `/config.js` when the page loads. By default that file expects the backend under `/backend` and Yorkie at the root of the site's own origin |
| `VITE_FRONTEND_URL` | No | none | Public URL the frontend is served at, e.g. `https://office.example.com`. Link previews on Slack, Facebook, X and similar apps need it for an absolute `og:url` and the `<url>/og-image.png` preview image. Unset, previews show only the title and description |
| `VITE_FRONTEND_BASENAME` | No | `/` | Router base path. Serving from a subpath needs more than this variable |
| `VITE_SERVICE_WORKER` | No | on | `off` turns off the offline app shell the [desktop app](https://wafflebase.io/docs/start/desktop.md#use-the-app-offline) uses to start without a connection, and removes one an earlier build installed |
| `VITE_GA_ID` | No | none | Google Analytics measurement ID. Leave unset unless the property is yours |
| `VITE_SENTRY_DSN` | No | none | Your Sentry project DSN for browser errors |
| `VITE_SENTRY_ENVIRONMENT` | No | build mode (`production`) | `environment` tag |
| `VITE_SENTRY_TRACES_SAMPLE_RATE` | No | `0.1` | Trace sampling rate, `0`–`1` |
| `VITE_DEMO_SHARED_TOKEN` | No | none | Share token for the sheet demo on the homepage |
| `VITE_DEMO_DOC_SHARED_TOKEN` | No | none | Share token for the docs demo |
| `VITE_DEMO_SLIDES_SHARED_TOKEN` | No | none | Share token for the slides demo |

## Frontend: build environment

These configure the build itself and are never compiled into the bundle.

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `SENTRY_AUTH_TOKEN` | No | none | When set, the build emits source maps, uploads them to Sentry, and deletes them from `dist` |
| `SENTRY_ORG` | With the token | `wafflebase` | Sentry organization to upload to. Set your own |
| `SENTRY_PROJECT` | With the token | `wafflebase` | Sentry project to upload to. Set your own |

## Documentation site

| Variable | Required | Default | What it does |
|----------|----------|---------|--------------|
| `VITE_GA_ID` | No | none | Google Analytics for the docs pages built by `pnpm build:all`. Template: `packages/documentation/.env.production.example` |

## Related

- [Deploy to production](https://wafflebase.io/docs/developers/self-hosting/deploy.md) to apply these values.
- [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md) for the OAuth variables in context.
- [Optional features](https://wafflebase.io/docs/developers/self-hosting/optional-features.md) for analytics, lakehouse, error tracking, and templates.
- [`packages/backend/README.md`](https://github.com/wafflebase/wafflebase/blob/main/packages/backend/README.md) for the per-variable rationale.
