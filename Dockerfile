# ---------------------------------------------------------------------------
# Stage 1: Build (runs on the CI host architecture — no QEMU emulation)
# ---------------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS builder

RUN corepack enable && corepack prepare pnpm@10.5.2 --activate

WORKDIR /app

# Copy package manifests and workspace config
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./
COPY packages/backend/package.json ./packages/backend/
COPY packages/core/package.json ./packages/core/
COPY packages/sheets/package.json ./packages/sheets/
COPY packages/docs/package.json ./packages/docs/
COPY packages/slides/package.json ./packages/slides/
COPY packages/board/package.json ./packages/board/

# Copy Prisma schema (needed by postinstall: prisma generate)
COPY packages/backend/prisma ./packages/backend/prisma

# Install all dependencies (runs natively — fast)
RUN pnpm install --frozen-lockfile --filter @wafflebase/backend...

# Copy source
COPY packages/core/ ./packages/core/
COPY packages/sheets/ ./packages/sheets/
COPY packages/docs/ ./packages/docs/
COPY packages/slides/ ./packages/slides/
COPY packages/board/ ./packages/board/
COPY packages/backend/ ./packages/backend/

# Build core → shared design tokens + geometry (JS + CSS) consumed by
# sheets/docs/slides. Its dist/ is gitignored, so it must be built before any
# consumer can resolve it.
WORKDIR /app/packages/core
RUN pnpm run build

# Build sheet → platform-independent JS bundle
WORKDIR /app/packages/sheets
RUN pnpm run build

# Build docs → platform-independent JS bundle
WORKDIR /app/packages/docs
RUN pnpm run build

# Build slides → backend type-checks against the emitted .d.ts because
# `tsconfig.build.json` clears `paths`, so resolution falls back to the
# workspace symlink + slides' `types` entry under `dist/`.
WORKDIR /app/packages/slides
RUN pnpm run build

# Build board → its `node` entry carries the sticky factory and section rules
# the `/api/v1` board endpoints build elements with (`@wafflebase/slides` stays
# an external import, resolved through slides' own `node` condition).
WORKDIR /app/packages/board
RUN pnpm run build

# Build backend → platform-independent JS via SWC
WORKDIR /app/packages/backend
RUN pnpm run build

# ---------------------------------------------------------------------------
# Stage 2: Runtime (target platform)
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim

# DuckDB downloads signed extensions on first use. The slim image does not
# include a system CA bundle, and the Delta extension is not published for all
# musl/Alpine targets (notably linux_arm64_musl).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@10.5.2 --activate

WORKDIR /app

# Copy workspace manifests
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./
COPY packages/backend/package.json ./packages/backend/
COPY packages/core/package.json ./packages/core/
COPY packages/sheets/package.json ./packages/sheets/
COPY packages/docs/package.json ./packages/docs/
COPY packages/slides/package.json ./packages/slides/
COPY packages/board/package.json ./packages/board/

# Copy Prisma schema (needed for prisma generate)
COPY packages/backend/prisma ./packages/backend/prisma

# Install production dependencies only, skip postinstall scripts to avoid
# needing the prisma CLI (which is a devDependency).
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter @wafflebase/backend...

# Install Prisma CLI (pinned version) and generate client for target platform.
# The CLI stays in the image so init containers can run `npx prisma migrate deploy`.
# npx finds it in the npm cache, which by default is in root's home: a container
# running as another user could not read it and would download the CLI again on
# every start. Writable too, because npm logs and locks there.
WORKDIR /app/packages/backend
ENV npm_config_cache=/app/.npm
RUN npx prisma@6.6.0 generate && chmod -R a+rwX /app/.npm

# Copy built artifacts from builder stage.
#
# Every workspace package the backend declares as a dependency needs its dist
# here, not just the ones whose absence happens to be survivable. The runtime
# stage copies each package's `package.json` (above), so Node resolves the
# `exports` map and then fails on the file it points at — `MODULE_NOT_FOUND`
# for `dist/node.cjs`, not "package not installed", which reads like a broken
# build rather than a missing COPY.
#
# `slides` was absent until v0.6.10 and the image still booted, because the
# backend's only value import of it was `template/seed/builders.ts` — reachable
# from the seed command, not from the Nest module graph. #1022 added
# `yorkie/slide-ops.ts` (`MemSlidesStore`), which `api/v1/slides.controller.ts`
# pulls into that graph, so the missing dist became a boot crash.
# `test/smoke-workspace-deps.cjs` now asserts this in CI.
# `core` is subpath-only and the backend imports it directly
# (`@wafflebase/core/document-link`, the chat document-link grammar), so its
# CommonJS build has to be here too; the engines bundle what they use of it.
COPY --from=builder /app/packages/core/dist /app/packages/core/dist
COPY --from=builder /app/packages/sheets/dist /app/packages/sheets/dist
COPY --from=builder /app/packages/docs/dist /app/packages/docs/dist
COPY --from=builder /app/packages/slides/dist /app/packages/slides/dist
COPY --from=builder /app/packages/board/dist /app/packages/board/dist
COPY --from=builder /app/packages/backend/dist /app/packages/backend/dist

# Pre-bundle the DuckDB extensions the lakehouse connector needs, for THIS
# platform (the runtime stage, not the builder's). Design §6 lists extension
# auto-download as a limitation and asks locked-down networks to pre-bundle;
# without this an egress-restricted deployment boots healthy and then fails
# its first lakehouse read against extensions.duckdb.org. The script also
# LOADs each one, so a platform whose binary is missing fails the build here
# rather than in production.
ENV LAKEHOUSE_DUCKDB_EXTENSION_DIR=/app/.duckdb-extensions
COPY packages/backend/scripts/bundle-duckdb-extensions.cjs ./scripts/
RUN node scripts/bundle-duckdb-extensions.cjs "$LAKEHOUSE_DUCKDB_EXTENSION_DIR"

# Bundle the Korean fonts that server-side PDF export and form filling measure
# and draw with, checked by SHA-256. A server must not fetch them per request.
ENV PDF_FONT_DIR=/app/.pdf-fonts
COPY packages/backend/scripts/bundle-pdf-fonts.cjs ./scripts/
RUN node scripts/bundle-pdf-fonts.cjs "$PDF_FONT_DIR"

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["node", "dist/main"]
