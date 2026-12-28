#!/usr/bin/env bash
# Run on the VPS from this folder: ./deploy.sh
# Builds, starts and checks everything. Safe to run again after a change.
set -euo pipefail
cd "$(dirname "$0")"

fail() { echo "ERROR: $*" >&2; exit 1; }

command -v docker >/dev/null || fail "Docker is not installed."
command -v ss >/dev/null || fail "The ss command is missing. Install it with: apt-get install -y iproute2"
docker compose version >/dev/null 2>&1 || fail "The Docker Compose plugin is not installed."
docker info >/dev/null 2>&1 || fail "Cannot reach Docker. Run this as root or a user in the docker group."

# Looks at every address, because other containers may publish a port on the Docker bridge only.
port_busy() {
  ss -ltnH | awk '{print $4}' | grep -q ":$1\$" || docker ps --format '{{.Ports}}' | grep -q ":$1->"
}

if [[ ! -f .env ]]; then
  port=8095
  while port_busy "$port"; do port=$((port + 1)); done
  password="$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n')"
  umask 077
  sed -e "s/^HOST_PORT=.*/HOST_PORT=$port/" -e "s/^DEMO_PASSWORD=.*/DEMO_PASSWORD=$password/" .env.example > .env
  echo "Created .env with a new password, using port $port."
fi
setting() { sed -n "s/^$1=//p" .env | tail -n 1; }
port="$(setting HOST_PORT)"
[[ -n "$(setting DEMO_PASSWORD)" ]] || fail "DEMO_PASSWORD is empty in .env."

echo "Building (the first build downloads Chromium, so allow a few minutes)..."
docker compose build
docker compose up -d

echo "Waiting for the app..."
for attempt in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1; then break; fi
  [[ "$attempt" -lt 60 ]] || { docker compose logs --tail 60; fail "The app did not become healthy."; }
  sleep 2
done

# Checks always use the simulated model, so deploying never spends money.
gate() {
  docker compose exec -T -e GATEWAY_URL= -e DATA_DIR=:memory: app \
    node --disable-warning=ExperimentalWarning dist/cli/gate.js --candidate "$1" --out /tmp/reports >/dev/null
}
echo "Checking the release gate..."
gate 1.5.1 || fail "Expected release 1.5.1 to pass the gate."
status=0; gate 1.5.0 || status=$?
[[ "$status" -eq 1 ]] || fail "Expected release 1.5.0 to be blocked (exit 1), got exit $status."

echo "Checking the test browser..."
docker compose exec -T app node --input-type=module -e "
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://127.0.0.1:8095/shop/classic/');
if (!(await page.getByTestId('cart-total').isVisible())) process.exit(1);
await browser.close();" || fail "Chromium could not open the demo shop inside the container."

address="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "Ready:    http://${address:-localhost}:$port"
echo "User:     $(setting DEMO_USER)"
echo "Password: $(setting DEMO_PASSWORD)"
[[ -n "$(setting GATEWAY_URL)" ]] && echo "Model:    live, capped at \$$(setting DAILY_BUDGET_USD) a day" || echo "Model:    simulated, no spend"
