# The web half of a self-hosted Wafflebase: Caddy serving the same-origin app
# and the docs, and proxying the API and Yorkie. See docs/design/self-hosting.md.
#
#   docker build -f docker/web/Dockerfile -t yorkieteam/wafflebase-web .

# The output is static files, so build once on the host architecture.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS builder

RUN corepack enable && corepack prepare pnpm@10.5.2 --activate

WORKDIR /app
ENV CI=true

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json ./packages/core/
COPY packages/sheets/package.json ./packages/sheets/
COPY packages/docs/package.json ./packages/docs/
COPY packages/slides/package.json ./packages/slides/
COPY packages/notes/package.json ./packages/notes/
COPY packages/board/package.json ./packages/board/
COPY packages/frontend/package.json ./packages/frontend/
COPY packages/documentation/package.json ./packages/documentation/

RUN pnpm install --frozen-lockfile \
      --filter wafflebase \
      --filter @wafflebase/frontend... \
      --filter @wafflebase/documentation

COPY packages/core/ ./packages/core/
COPY packages/sheets/ ./packages/sheets/
COPY packages/docs/ ./packages/docs/
COPY packages/slides/ ./packages/slides/
COPY packages/notes/ ./packages/notes/
COPY packages/board/ ./packages/board/
COPY packages/frontend/ ./packages/frontend/
COPY packages/documentation/ ./packages/documentation/

# The app needs about 3 GB of heap to bundle; Node's own limit is lower on a
# machine with less than 8 GB.
RUN VITE_SAME_ORIGIN=true NODE_OPTIONS=--max-old-space-size=4096 pnpm build:all

# `.dockerignore` keeps every `.env*` file out of the context, so no address or
# analytics ID of another deployment can be compiled in. This proves it.
# `.well-known` holds wafflebase.io's own proofs of ownership.
RUN rm -rf packages/frontend/dist/.well-known \
    && ! grep -rl 'googletagmanager\.com' packages/frontend/dist \
    && ! grep -rlE --exclude-dir=docs \
         'https://yorkie\.wafflebase\.io|"https?://localhost:(3000|8080)"' \
         packages/frontend/dist

FROM caddy:2.11.9-alpine

# The binary carries `cap_net_bind_service`, which makes it fail to start when
# a container drops all capabilities. It listens on 8080 and 8443, so it needs
# none. Volumes mounted at /data and /config inherit their owner from here.
RUN setcap -r /usr/bin/caddy \
    && mkdir -p /data /config \
    && chown -R 1000:1000 /data /config

COPY docker/web/Caddyfile /etc/caddy/Caddyfile
COPY --from=builder /app/packages/frontend/dist /srv

RUN SITE_ADDRESS=:8080 caddy validate --config /etc/caddy/Caddyfile

# By number: Kubernetes' `runAsNonRoot` cannot check a name.
USER 1000:1000

EXPOSE 8080 8443
