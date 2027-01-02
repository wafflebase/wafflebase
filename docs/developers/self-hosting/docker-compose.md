# Install with Docker Compose

> Documentation index: https://wafflebase.io/docs/llms.txt

Run a complete Wafflebase on one machine with one command: the app, the backend, and its databases. You do not need an OAuth app, Node.js, or a checkout.

::: info Before you start
- You need [Docker](https://docs.docker.com/get-docker/) with Compose 2.24 or later, about 4 GB of free memory, and 10 GB of disk.
- On an Intel or AMD machine, MongoDB needs a CPU with AVX. Some low-end virtual machines lack it.
- To serve other people, have a domain name that points at the machine, with ports 80 and 443 open.
:::

## Install

1. Run the installer. It creates a `wafflebase` directory where you run it:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/wafflebase/wafflebase/main/docker/selfhost/install.sh | sh
   ```

2. Open the URL it prints, and sign in with the email and password under it.

To choose the first account's email or another port, pass options after `sh -s --`:

```bash
curl -fsSL https://raw.githubusercontent.com/wafflebase/wafflebase/main/docker/selfhost/install.sh | sh -s -- --port 8090 --email you@example.com
```

The site answers only on this machine until you give it a domain. The first account is also the [administrator](https://wafflebase.io/docs/developers/self-hosting/configuration.md#backend-templates) of the instance.

Every later command on this page runs in the `wafflebase` directory:

```bash
cd wafflebase
```

### Install from a checkout

Build the images from source instead of downloading them. Building needs about 6 GB of memory for Docker.

```bash
docker/selfhost/install.sh --build
```

The files stay in `docker/selfhost`, so run the later commands there.

### Install without the script

1. Download `compose.yaml`, `compose.https.yaml`, and `.env.example` from [`docker/selfhost`](https://github.com/wafflebase/wafflebase/tree/main/docker/selfhost) into an empty directory.
2. Copy the settings file and make it private:

   ```bash
   cp .env.example .env
   chmod 600 .env
   ```

3. Open `.env` and fill in every empty value under **First account** and **Secrets**. Generate each secret with:

   ```bash
   openssl rand -hex 32
   ```

4. Start it:

   ```bash
   docker compose up -d
   ```

## Put it on a domain

1. Point the domain's DNS record at the machine.
2. In the directory that contains `wafflebase`, run the installer again with the domain:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/wafflebase/wafflebase/main/docker/selfhost/install.sh | sh -s -- --domain office.example.com
   ```

Wafflebase gets a certificate, renews it, and serves `https://office.example.com` on ports 80 and 443. Your data and secrets stay as they are.

::: warning
Use https for anyone who is not on the machine itself. On plain `http://` at any other address, passwords travel unprotected and browsers turn off some features, such as parts of copy and paste.
:::

### Use your own reverse proxy

If another proxy already holds ports 80 and 443, let it handle https and forward to Wafflebase.

1. In `.env`, set the address people use, and trust the proxy on this machine to report who they are:

   ```env
   PUBLIC_URL=https://office.example.com
   HTTP_BIND=127.0.0.1:8080
   TRUSTED_PROXIES=private_ranges
   ```

2. Apply it:

   ```bash
   docker compose up -d
   ```

3. Forward every path to `http://127.0.0.1:8080`. In the proxy, set `X-Forwarded-For` and `X-Forwarded-Proto`, turn off response buffering, allow request bodies of 100 MB, and raise the read timeout above a minute.

::: danger
Set `TRUSTED_PROXIES` only while `HTTP_BIND` starts with `127.0.0.1:`. Otherwise a visitor on a trusted network can pretend to have another address and get around the sign-in limit.
:::

## Invite teammates

1. In your workspace settings, create an invite link and send it to a teammate.
2. They open it, create an account with a password, and join the workspace.

Anyone who has the link can create an account until it expires or you revoke it. See [Sign in with a password](https://wafflebase.io/docs/developers/self-hosting/sign-in.md#sign-in-with-a-password).

## Reset a password

1. Run this with the person's email address. It prints a new password:

   ```bash
   docker compose exec backend node dist/auth/reset-local-password.js teammate@example.com
   ```

Changing `LOCAL_ADMIN_PASSWORD` in `.env` does not change the first account's password; use this command for it too.

## Add GitHub or Google sign-in

1. Create the OAuth app as described in [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md). The backend is under `/backend` of your site, so the callback URLs are `https://office.example.com/backend/auth/github/callback` and `https://office.example.com/backend/auth/google/callback`.
2. Put the values in a file named `backend.env`:

   ```env
   GITHUB_CLIENT_ID=your_client_id
   GITHUB_CLIENT_SECRET=your_client_secret
   GITHUB_CALLBACK_URL=https://office.example.com/backend/auth/github/callback
   ```

3. Apply it:

   ```bash
   docker compose up -d
   ```

Password sign-in keeps working. A password account and a GitHub or Google account with the same email stay separate accounts.

`backend.env` takes any other variable in [Configuration](https://wafflebase.io/docs/developers/self-hosting/configuration.md) too, except the ones `compose.yaml` already sets.

## Back up

Each document is split between PostgreSQL, MongoDB, and MinIO, so back up all three at the same moment. The site is offline while you do.

1. Stop what writes to them:

   ```bash
   docker compose stop web backend yorkie
   ```

2. Save the three stores and your secrets:

   ```bash
   mkdir -p backup
   chmod 700 backup
   docker compose exec -T postgres pg_dump -U wafflebase -Fc wafflebase > backup/postgres.dump
   docker compose exec -T mongo sh -c 'mongodump --quiet -u wafflebase -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db yorkie-meta --archive --gzip' > backup/mongo.gz
   docker run --rm -v wafflebase-selfhost_minio-data:/data:ro postgres:16 tar -cz -C /data . > backup/minio.tar.gz
   cp .env backup/env
   ```

3. Start the site again:

   ```bash
   docker compose up -d
   ```

Copy the `backup` directory to another machine, and `backend.env` with it if you have one.

## Restore

::: danger
Restoring replaces everything in the current instance.
:::

1. On a new machine, copy `backup/env` to `wafflebase/.env` before anything else, then [install](#install). On the same machine, skip this step.
2. In the `wafflebase` directory, with `backup` inside it, stop the site and its file store:

   ```bash
   docker compose stop web backend yorkie minio
   ```

3. Load the three stores:

   ```bash
   docker compose exec -T postgres dropdb -U wafflebase --force wafflebase
   docker compose exec -T postgres createdb -U wafflebase wafflebase
   docker compose exec -T postgres pg_restore -U wafflebase -d wafflebase < backup/postgres.dump
   docker compose exec -T mongo sh -c 'mongorestore --quiet -u wafflebase -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --drop --archive --gzip' < backup/mongo.gz
   docker run --rm -i -v wafflebase-selfhost_minio-data:/data postgres:16 sh -c 'find /data -mindepth 1 -delete && tar -xz -C /data' < backup/minio.tar.gz
   ```

4. Start it:

   ```bash
   docker compose up -d
   ```

## Upgrade

1. [Back up](#back-up) first. Database changes cannot be undone by going back to an older version.
2. Run the same installer command again, in the directory that contains `wafflebase`:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/wafflebase/wafflebase/main/docker/selfhost/install.sh | sh
   ```

It downloads the new version, updates the database, and restarts the site. It keeps `.env` and `backend.env`, and replaces `compose.yaml`; keep changes of your own in `compose.override.yaml`, and add that file to `COMPOSE_FILE` in `.env`.

By default you get the newest build of the main branch. To stay on a release, pass its tag with `--version v0.7.5`.

## See what is running

Show each service and its state:

```bash
docker compose ps
```

Read the backend's log:

```bash
docker compose logs backend
```

For errors, see [Troubleshooting](https://wafflebase.io/docs/developers/self-hosting/troubleshooting.md).

## Uninstall

1. Stop and remove the containers. Your data stays, and `docker compose up -d` brings the site back:

   ```bash
   docker compose down
   ```

2. To delete every document, file, and account as well, run this instead:

   ```bash
   docker compose down --volumes
   ```

3. Delete the `wafflebase` directory.

## Known limitations

- Everything runs on one machine, with one copy of each service. To run several, see [Deploy on Kubernetes](https://wafflebase.io/docs/developers/self-hosting/kubernetes.md).
- The desktop app, the iOS app, and `wafflebase login` cannot sign in with a password. The CLI works with an API key and `--server https://office.example.com/backend`.
- There is no password reset by email.

## Related

- [Configuration](https://wafflebase.io/docs/developers/self-hosting/configuration.md) for the variables `backend.env` accepts.
- [Sign-in providers](https://wafflebase.io/docs/developers/self-hosting/sign-in.md) for GitHub, Google, and Apple in detail.
- [Optional features](https://wafflebase.io/docs/developers/self-hosting/optional-features.md) for the template gallery, lakehouse, and analytics.
- [Troubleshooting](https://wafflebase.io/docs/developers/self-hosting/troubleshooting.md) when something does not start.
