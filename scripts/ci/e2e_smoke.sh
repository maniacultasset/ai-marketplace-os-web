#!/usr/bin/env bash
# The browser smoke run: the @smoke specs against a real backend, on a stack of its own.
#
#   BACKEND_DIR=<backend checkout> scripts/ci/e2e_smoke.sh [playwright arguments]
#
# Needs Docker, uv, this repo's node_modules and Playwright's Chromium, and in BACKEND_DIR a `.env`
# (`cp .env.example .env`) and its Python packages (`uv sync --frozen --all-packages`). It reads
# BACKEND_DIR and never writes to it. With arguments it runs those instead of `--grep @smoke`.
#
# 1. The V2 switches are read from the backend's scripts/deploy/gcp/prod.env, so the run follows
#    production and nothing here changes when a switch does. The file is searched for those names
#    only, never sourced: it also holds production's sign-in and marketplace settings.
# 2. The backend's scripts/e2e/lib/fresh_stack.sh brings up a stack with its own compose project and
#    ports and the demo seed. The marketplace error maps and capabilities and the health checks are
#    loaded, and the fake marketplace and one job worker (stub AI engine) start.
# 3. Vite serves this checkout on WEB_PORT (default 5273) in front of that API, and Playwright runs.
# 4. A green smoke run is then checked for tests that skipped themselves (e2e_smoke_ran.ts): it fails
#    unless the seller journey and the health tests ran. Only a switch that is off in production
#    excuses them, and the run then says so in a warning.
# Everything started here is stopped and the stack removed at the end, whatever happened. After a
# failure the backend's logs are in test-results/backend-logs/.
set -euo pipefail

web="$(cd "$(dirname "$0")/../.." && pwd)"
: "${BACKEND_DIR:?BACKEND_DIR must name a checkout of the backend}"
backend="$(cd "$BACKEND_DIR" && pwd)"
port="${WEB_PORT:-5273}"
smoke=""
if [ $# -eq 0 ]; then
  smoke=1
  set -- --grep @smoke --reporter=list,html,json
fi

fail() { echo "e2e_smoke: $*" >&2; exit 1; }

for file in .env scripts/e2e/lib/fresh_stack.sh scripts/e2e/lib/v2_switches.sh scripts/deploy/gcp/prod.env scripts/ci/fake_marketplace.sh; do
  [ -f "$backend/$file" ] || fail "no $file in BACKEND_DIR"
done
! curl -s -o /dev/null "http://localhost:$port/" || fail "port $port is in use (set WEB_PORT)"

switches="" stack="" fake_port="" worker="" vite_pid=""
cleanup() {
  status=$?
  trap - EXIT
  set +e
  [ -z "$vite_pid" ] || kill "$vite_pid" 2>/dev/null
  cd "$backend" || exit 1
  [ -z "$worker" ] || bash -c "$WORKER_STOP"
  [ -z "$fake_port" ] || scripts/ci/fake_marketplace.sh stop "$fake_port"
  if [ -n "$stack" ]; then
    if [ "$status" -ne 0 ]; then
      mkdir -p "$web/test-results/backend-logs"
      cp "$stack"/logs/*.log "$web/test-results/backend-logs/"
    fi
    scripts/e2e/lib/fresh_stack.sh down "$stack"
  fi
  [ -z "$switches" ] || rm -f "$switches"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cd "$backend"

# production's value of one setting; a setting it does not name is a fault, never a default
production() {
  local value
  value="$(sed -n "s/^$1=//p" scripts/deploy/gcp/prod.env | tail -1)"
  [ -n "$value" ] || fail "prod.env does not set $1"
  printf '%s=%s\n' "$1" "$value"
}

# shellcheck disable=SC1091
. scripts/e2e/lib/v2_switches.sh
acme="$(uv run --frozen python -c "from app.db.seed_ops import seed_tenant_id; print(seed_tenant_id('acme'))")"
switches="$(mktemp "${TMPDIR:-/tmp}/kuinn-e2e-smoke.XXXXXX")"
for name in $V2_ON $V2_OFF creation_gate_mode; do
  production "$(printf '%s' "$name" | tr '[:lower:]' '[:upper:]')" >>"$switches"
done
echo "e2e_smoke: production's switches"
sed 's/^/  /' "$switches"
{
  echo "V2_PILOT_TENANT_IDS=$acme" # a switch on `pilot` is on for the brand the specs use
  echo "DASHBOARD_BASE_URL=http://localhost:$port"
  echo "RATE_LIMIT_PER_TENANT_PER_MIN=100000"
  echo "RATE_LIMIT_PER_IP_PER_MIN=100000"
} >>"$switches"

stack="$(FRESH_ENV_FILE="$switches" scripts/e2e/lib/fresh_stack.sh up --profile e2e | sed -n 's/^STACK_DIR=//p' | tail -1)"
[ -n "$stack" ] || fail "the stack did not come up"
set -a
# shellcheck disable=SC1091
. "$stack/env"
set +a
# the backend's own scripts (the login limiter reset) then act on this stack, never on another one
export FRESH_STACK_WORKTREE_ENV="$stack/worktree.env"
grep -E '^(COMPOSE_PROJECT_NAME|[A-Z_]+_HOST_PORT)=' "$stack/env" >"$FRESH_STACK_WORKTREE_ENV"

# what production's migrate job loads and the demo seed does not
bash -c "$MKOS_CLI errors load"
bash -c "$MKOS_CLI errors load --marketplace flipkart"
bash -c "$MKOS_CLI capabilities load"
bash -c "$MKOS_CLI checks load"
fake_port="$FAKE_MARKETPLACE_HOST_PORT"
scripts/ci/fake_marketplace.sh start "$fake_port"
worker=1
bash -c "$WORKER_START"

cd "$web"
# shellcheck disable=SC2154 # base_url comes from the stack's env file
export DEV_API_PROXY_TARGET="$base_url" E2E_API_URL="$base_url" E2E_BASE_URL="http://localhost:$port"
export E2E_FAKE_MARKETPLACE_URL="$FAKE_URL" E2E_BACKEND_DIR="$backend"
node node_modules/vite/bin/vite.js --port "$port" --strictPort >"$stack/logs/vite.log" 2>&1 &
vite_pid=$!
for _ in $(seq 1 60); do
  kill -0 "$vite_pid" 2>/dev/null || { cat "$stack/logs/vite.log" >&2; fail "vite stopped"; }
  ! curl -s -o /dev/null "$E2E_BASE_URL/" || break
  sleep 1
done

started="$(date +%s)"
result=0
export PLAYWRIGHT_JSON_OUTPUT_FILE="$web/test-results/smoke.json" PLAYWRIGHT_HTML_OPEN=never
pnpm exec playwright test "$@" || result=$?
if [ -n "$smoke" ] && [ "$result" -eq 0 ]; then
  is_on() { grep -qiE "^$1=(true|on|pilot)\$" "$switches"; }
  may_skip=(v2-switches.spec.ts) # it holds a test for each state of a switch: one of them skips
  is_on LISTING_HEALTH_ENABLED || may_skip+=(v2-listing-health.spec.ts v2-journey.spec.ts)
  is_on LISTING_HEALTH_FIXES_ENABLED || may_skip+=(v2-journey.spec.ts)
  node scripts/ci/e2e_smoke_ran.ts "$PLAYWRIGHT_JSON_OUTPUT_FILE" "${may_skip[@]}" || result=1
fi
echo "e2e_smoke: browser part $(($(date +%s) - started)) s, status $result"
exit "$result"
