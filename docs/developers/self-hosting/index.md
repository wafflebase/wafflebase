# Self-hosting

> Documentation index: https://wafflebase.io/docs/llms.txt

Self-hosting runs Wafflebase on your own infrastructure so your documents, accounts, and files stay on servers you control.

Wafflebase is open source under the Apache-2.0 license. Use self-hosting to:

- Run a private instance for your team on your own domain
- Keep every document, account, and uploaded file inside your network
- Develop and test changes on `localhost` with the full stack

## Choose how to run it

| Way | Choose it when |
|-----|----------------|
| [Docker Compose](https://wafflebase.io/docs/developers/self-hosting/docker-compose.md) | You have one machine. One command starts everything, and you do not need an OAuth app |
| [Kubernetes](https://wafflebase.io/docs/developers/self-hosting/kubernetes.md) | You already run a cluster and want to use the Helm chart |
| [By hand](https://wafflebase.io/docs/developers/self-hosting/deploy.md) | You host the frontend, the backend, and the databases separately, on addresses of your own |

## What you run

Docker Compose and Kubernetes run the same parts behind one address:

```text
Browser ──► Web (app + proxy) ─┬─► Backend ──► PostgreSQL, blob store (S3)
                               │     ▲
                               │     │ access checks
                               └─► Yorkie ──► MongoDB
```

When you deploy by hand, you serve the frontend yourself, and browsers reach the backend and Yorkie at their own addresses.

| Component | What it does |
|-----------|--------------|
| Frontend | The app, as static files. The `yorkieteam/wafflebase-web` image serves it with the proxy and these docs |
| Backend | Sign-in, permissions, file storage, datasources, chat, notifications, and the REST API. Image: `yorkieteam/wafflebase` |
| Yorkie | Real-time sync of document content between browsers |
| MongoDB | Where Yorkie keeps document content. Without it, Yorkie loses documents when it restarts |
| PostgreSQL | Accounts, workspaces, document records, folders, share links, API keys, chat channels and messages, bots, notifications, and templates |
| Blob store | Uploaded files, PDFs, images, and images embedded in documents |

## Requirements

Docker Compose needs only Docker, with Compose 2.24 or later. To develop, or to deploy by hand, you need:

| Component | Version |
|-----------|---------|
| Node.js | 22 (the repository's `.nvmrc`) |
| pnpm | 10.5.2 (`corepack enable` picks up the pinned version) |
| PostgreSQL | 16 is what is built and tested |
| Docker Compose | v2 (`docker compose`, not `docker-compose`) |

People sign in with a password, or with GitHub, Google, or Apple if you set one up. See [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md).

## Where your data lives

- **PostgreSQL**: user profiles, workspaces, document records, folders, share links, API keys, chat channels and messages, bots, reports and blocks, notifications, and template listings.
- **Yorkie's MongoDB**: document content (cells, text, slides, notes, board elements, comments) and its version history.
- **Blob store**: uploaded files and embedded images.

Back up all three. Nothing is sent to a third party unless you turn it on: Google Analytics (`VITE_GA_ID`), error tracking (`SENTRY_DSN`, `VITE_SENTRY_DSN`), view analytics, and chat link previews (`WAFFLEBASE_CHAT_UNFURL_ENABLED`), which fetch the linked pages, each stay off until you set them, and the analytics pipeline runs on Kafka and StarRocks services you host yourself.

## Get started

1. [Install with Docker Compose](https://wafflebase.io/docs/developers/self-hosting/docker-compose.md) and sign in.
2. [Put it on a domain](https://wafflebase.io/docs/developers/self-hosting/docker-compose.md#put-it-on-a-domain) with https.
3. [Invite teammates](https://wafflebase.io/docs/developers/self-hosting/docker-compose.md#invite-teammates).

## Tasks

| To do this | See |
|------------|-----|
| Install, upgrade, back up, or remove a one-machine instance | [Install with Docker Compose](https://wafflebase.io/docs/developers/self-hosting/docker-compose.md) |
| Install the Helm chart | [Deploy on Kubernetes](https://wafflebase.io/docs/developers/self-hosting/kubernetes.md) |
| Run Wafflebase from source to change it | [Local development](https://wafflebase.io/docs/developers/self-hosting/local-development.md) |
| Look up an environment variable | [Configuration](https://wafflebase.io/docs/developers/self-hosting/configuration.md) |
| Set up password, GitHub, Google, or Apple sign-in | [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md) |
| Build, migrate, and run behind TLS | [Deploy to production](https://wafflebase.io/docs/developers/self-hosting/deploy.md) |
| Enforce per-document access at the sync layer | [Turn on per-document access control](https://wafflebase.io/docs/developers/self-hosting/deploy.md#turn-on-per-document-access-control) |
| Configure file and image storage | [Set up blob storage](https://wafflebase.io/docs/developers/self-hosting/deploy.md#set-up-blob-storage) |
| Turn on analytics, lakehouse, error tracking, or the template gallery | [Optional features](https://wafflebase.io/docs/developers/self-hosting/optional-features.md) |
| Fix a startup, sign-in, or upload error | [Troubleshooting](https://wafflebase.io/docs/developers/self-hosting/troubleshooting.md) |

## Next steps

- [Install with Docker Compose](https://wafflebase.io/docs/developers/self-hosting/docker-compose.md) to try it on your machine first.
- [Configuration](https://wafflebase.io/docs/developers/self-hosting/configuration.md) to see what you can change.
- [CLI](https://wafflebase.io/docs/developers/cli/index.md) to script your instance once it runs.
