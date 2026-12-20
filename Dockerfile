# ============================================================================
# Repent Enterprise — POS & Retail Management System
# Docker image for the LOCAL BRANCH DEPLOYMENT (APP_MODE=local, local
# PostgreSQL, server-to-server sync with the cloud hub).
# Developed and Powered by KINGSTECH PLC.
#
# Debian-based (oven/bun:1), NOT alpine: sharp, exceljs and the Prisma engine
# binaries are built for glibc; a musl (alpine) base would break them.
#
# Stages:
#   deps      — full `bun install` (layer-cached on package.json + bun.lock)
#   builder   — `prisma generate` + `bun run build` → .next/standalone
#   prod-deps — production-only node_modules (the runner needs the prisma CLI)
#   runner    — standalone server + production node_modules, runs
#               docker/entrypoint.sh (wait for DB → prisma db push → server)
#
# Used by docker-compose.yml. Full step-by-step guide: docs/LOCAL_DEPLOYMENT.md
# ============================================================================

# ----------------------------------------------------------------------------
# Stage 1 — dependencies
#
# Scripts are intentionally NOT ignored (`--ignore-scripts` is deliberately
# NOT used): the root postinstall (`prisma generate`, see package.json) must
# run here, and skipping scripts would also skip @prisma/engines' download of
# the native engine binaries. prisma/schema.prisma is copied alongside the
# manifests for exactly that reason — `prisma generate` needs the schema but
# no database. Copying just these three files keeps the layer cached across
# source-code-only changes.
# ----------------------------------------------------------------------------
FROM oven/bun:1 AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY prisma/schema.prisma ./prisma/schema.prisma
RUN bun install --frozen-lockfile

# ----------------------------------------------------------------------------
# Stage 2 — build the Next.js standalone bundle
#
# `bun run build` calls the repo's own script (package.json — do not inline
# it here, the standalone assembly steps must run):
#
#   env -u DATABASE_URL -u DIRECT_URL next build \
#     && cp -r .next/static .next/standalone/.next/ \
#     && cp -r public .next/standalone/
#
# `env -u` strips the database URLs, so the build is DB-less — correct: there
# is no database at build time and `next build` must never touch one.
# next.config.ts already sets output: "standalone".
# ----------------------------------------------------------------------------
FROM oven/bun:1 AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN bunx prisma generate && bun run build

# ----------------------------------------------------------------------------
# Stage 3 — production-only dependencies
#
# The runner image needs the Prisma CLI at boot: docker/entrypoint.sh runs
# `prisma db push` to create/update the local schema before the server
# starts. `--production` installs only "dependencies" — devDependencies
# (eslint, tailwind, typescript, ...) never reach the final image.
# ----------------------------------------------------------------------------
FROM oven/bun:1 AS prod-deps
WORKDIR /app
COPY package.json bun.lock ./
COPY prisma/schema.prisma ./prisma/schema.prisma
RUN bun install --frozen-lockfile --production

# ----------------------------------------------------------------------------
# Stage 4 — runner
#
# Base is oven/bun:1 (not node:22-slim) so the runtime matches the build
# stages exactly (same glibc for the sharp and Prisma engine binaries) and
# the server starts the same way as a native install (`bun server.js`, the
# same entrypoint `bun run start` uses).
# ----------------------------------------------------------------------------
FROM oven/bun:1 AS runner
WORKDIR /app

# Guarantee TLS root certificates for the sync daemon's HTTPS calls to the
# cloud hub (no-op if the base image already ships ca-certificates).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# The Next.js standalone server binds to HOSTNAME when it is set. Docker
# always sets HOSTNAME to the container id, which is not a bindable address —
# pin it to 0.0.0.0 so the app listens on every interface (localhost for the
# healthcheck, laptop IP for other tills on the shop LAN).
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# Self-contained server bundle produced by `next build`: server.js, .next/,
# public/ and its own traced node_modules (including the generated Prisma
# client and the native query engine, both linux/glibc like this base).
COPY --from=builder /app/.next/standalone ./

# Overlay the production-only node_modules on top of the traced one. This adds
# the `prisma` CLI used by the entrypoint at boot and guarantees every
# runtime dependency resolves (serverExternalPackages such as exceljs).
# COPY merges directory trees; every version comes from the same frozen
# lockfile, so nothing can diverge from what the build traced.
COPY --from=prod-deps /app/node_modules ./node_modules

# The schema for the boot-time `prisma db push`, and the entrypoint itself.
# prisma/seed.ts is NOT in the build context (.dockerignore): a branch never
# seeds — its data arrives from the cloud hub via bootstrap.
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY docker/entrypoint.sh ./docker/entrypoint.sh
RUN chmod +x ./docker/entrypoint.sh

EXPOSE 3000
ENTRYPOINT ["./docker/entrypoint.sh"]
