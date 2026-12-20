#!/usr/bin/env bash
# ============================================================================
# Repent Enterprise — POS & Retail Management System
# Container entrypoint for the LOCAL BRANCH DEPLOYMENT.
# Developed and Powered by KINGSTECH PLC.
#
# 1. Wait for the local PostgreSQL database to accept connections.
# 2. Create / update the database schema (prisma db push — additive,
#    idempotent; runs on every boot so releases that add tables/columns apply
#    automatically).
# 3. Start the Next.js standalone server (`bun server.js`). The server reads
#    PORT (default 3000) and HOSTNAME from the environment itself.
#
# Database wait strategy: `pg_isready` is not available in this image and `pg`
# is not a dependency, so the loop probes with `bunx prisma db push` itself —
# it fails fast while the database is unreachable and, once it succeeds, the
# schema is already applied (no separate probe needed). Output is NOT hidden:
# a real error (bad credentials, schema problem) prints on every attempt and
# the container exits after the final attempt.
#
# NOTE: `prisma db push` deliberately runs WITHOUT --accept-data-loss. If a
# schema update would destroy data, the container stops loudly instead of
# silently wiping the till's database. `restart: unless-stopped` will retry,
# which keeps the error visible in `docker compose logs app` — resolve the
# cause (usually: ask the administrator) before forcing anything.
#
# Keep this file with LF line endings (it runs inside a Linux container).
# ============================================================================
set -e

echo "[entrypoint] Repent Enterprise POS — local branch deployment"

# The Prisma CLI requires both (schema.prisma: url + directUrl). Fail with a
# clear message if the compose env is misconfigured.
: "${DATABASE_URL:?DATABASE_URL is not set — copy deploy/.env.example to .env and fill it in (docs/LOCAL_DEPLOYMENT.md)}"
: "${DIRECT_URL:?DIRECT_URL is not set — copy deploy/.env.example to .env and fill it in (docs/LOCAL_DEPLOYMENT.md)}"

attempt=1
max_attempts=60
# Bash's `until` disables errexit for the condition command, so a failing
# probe retries instead of aborting the script.
until bunx prisma db push --skip-generate; do
  if [ "$attempt" -ge "$max_attempts" ]; then
    echo "[entrypoint] Database still not reachable after ${max_attempts} attempts — giving up." >&2
    exit 1
  fi
  echo "[entrypoint] Waiting for database... (attempt ${attempt}/${max_attempts})"
  attempt=$((attempt + 1))
  sleep 2
done

echo "[entrypoint] Database schema ready — starting the application on port ${PORT:-3000}"

# Replace the shell so the server is PID 1 and receives docker stop signals.
exec bun server.js
