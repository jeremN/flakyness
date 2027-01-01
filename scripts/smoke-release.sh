#!/usr/bin/env bash
# Installs Flackyness from deploy/docker-compose.yml in a temporary directory
# and follows the documented first steps: migrate, create an admin, sign in to
# the dashboard, upload a report, read it back, restart.
#
# The two images must already exist locally under the tag given as $1:
#   ghcr.io/jeremn/flakyness/{api,dashboard}:<tag>
set -euo pipefail

version="${1:?usage: smoke-release.sh <image tag>}"
root="$(cd "$(dirname "$0")/.." && pwd)"
dir="$(mktemp -d)"
api=http://127.0.0.1:18080
web=http://127.0.0.1:13000

cp "$root/deploy/docker-compose.yml" "$dir/"
cat > "$dir/.env" <<ENV
FLACKYNESS_VERSION=$version
DB_PASSWORD=$(openssl rand -hex 16)
ADMIN_TOKEN=$(openssl rand -hex 16)
READ_TOKEN=$(openssl rand -hex 16)
ORIGIN=$web
API_PUBLISH=127.0.0.1:18080
DASHBOARD_PUBLISH=127.0.0.1:13000
ENV
# shellcheck disable=SC1091
. "$dir/.env"

compose() { docker compose -p flackyness-smoke --project-directory "$dir" -f "$dir/docker-compose.yml" "$@"; }
finish() {
  status=$?
  [ "$status" -eq 0 ] || compose logs --tail 50 || true
  compose down -v >/dev/null 2>&1 || true
  rm -rf "$dir"
  exit "$status"
}
trap finish EXIT

fail() { echo "FAIL: $1" >&2; exit 1; }
expect() { [ "$2" = "$3" ] || fail "$1: expected '$3', got '$2'"; echo "ok: $1"; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
admin() { curl -sf -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' "$@"; }

compose up -d --wait --wait-timeout 180 postgres api dashboard

expect 'API version' "$(curl -sf "$api/api/v1" | jq -r .version)" "$(jq -r .version "$root/package.json")"
expect 'reads need a token' "$(code "$api/api/v1/projects")" 401
expect 'dashboard sends visitors to sign in' "$(curl -s -o /dev/null -w '%{redirect_url}' "$web/")" "$web/login"

password="$(admin "$api/api/v1/admin/users" \
  -d '{"email":"smoke@example.com","displayName":"Smoke","isGlobalAdmin":true}' | jq -r .temporaryPassword)"
# A same-origin form POST: proves ORIGIN reaches the built dashboard (403 otherwise).
login="$(curl -s -D - -o /dev/null -H "Origin: $web" -H 'Accept: text/html' \
  --data-urlencode email=smoke@example.com --data-urlencode "password=$password" "$web/login")"
grep -qi '^set-cookie: fk_session=' <<<"$login" || fail "dashboard sign-in: $(head -1 <<<"$login")"
echo 'ok: dashboard sign-in'

project="$(admin "$api/api/v1/admin/projects" -d '{"name":"smoke"}')"
id="$(jq -r .project.id <<<"$project")"
report='<testsuites><testsuite name="s"><testcase name="works" classname="s" time="0.1"/></testsuite></testsuites>'
expect 'report upload' "$(code -H "Authorization: Bearer $(jq -r .token <<<"$project")" \
  -H 'Content-Type: application/xml' --data "$report" \
  "$api/api/v1/reports?branch=main&commit=abc1234&wait=true")" 201

# Same command as an upgrade: migrations run again and the data is still there.
compose up -d --force-recreate --wait --wait-timeout 180 postgres api dashboard
expect 'run kept after restart' "$(curl -sf -H "Authorization: Bearer $READ_TOKEN" \
  "$api/api/v1/projects/$id/runs" | jq '.runs | length')" 1
