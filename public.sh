#!/usr/bin/env bash
# Publishes Assay at a public HTTPS address with no password, through the server's Caddy.
# Caddy signs in to Assay itself, so the app's own password still protects direct access.
set -euo pipefail
domain="${1:-}"
conf=/etc/caddy/Caddyfile
cd "$(dirname "$0")"
stop() { echo; echo "STOPPED: $*" >&2; exit 1; }
setting() { sed -n "s/^$1=//p" .env | tail -n 1; }
[[ -n "$domain" ]] || stop "Usage: ./public.sh demo.example.com"
port="$(setting HOST_PORT)"
[[ -z "$(setting GATEWAY_URL)" ]] || stop "A live model is connected, so strangers could spend your model budget. Not opening without a password."
curl -fsS "http://127.0.0.1:$port/health" >/dev/null || stop "Assay is not running on port $port. Run ./deploy.sh first."

echo "== limiting Assay's share of the server"
if ! grep -q '^    cpus:' docker-compose.yml && [[ "$(nproc)" -ge 2 ]]; then
  sed -i 's/^    mem_limit: .*/&\n    cpus: 1.5/' docker-compose.yml
fi
sed -i 's/^BIND_ADDRESS=.*/BIND_ADDRESS=127.0.0.1/' .env
docker compose up -d </dev/null
for _ in $(seq 1 30); do curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1 && break; sleep 2; done
curl -fsS "http://127.0.0.1:$port/health" >/dev/null || stop "Assay did not come back. Run: docker compose logs --tail 40"

echo "== updating Caddy"
token="$(printf '%s:%s' "$(setting DEMO_USER)" "$(setting DEMO_PASSWORD)" | base64 -w0)"
backup="$conf.bak.assay-$(date +%Y%m%d-%H%M%S)"
new="$conf.assay-new"
cp -p "$conf" "$backup"
cp -p "$conf" "$new"
awk -v start="$domain {" '$0 == start { skip = 1 } !skip { print } skip && $0 == "}" { skip = 0 }' "$conf" > "$new"
if grep -qF "$domain" "$new"; then rm -f "$new" "$backup"; stop "$domain is set up in the Caddyfile in a way I did not write. Nothing was changed."; fi
printf '\n%s {\n\theader X-Robots-Tag "noindex, nofollow"\n\treverse_proxy 127.0.0.1:%s {\n\t\theader_up Authorization "Basic %s"\n\t}\n}\n' "$domain" "$port" "$token" >> "$new"
if ! problem="$(caddy adapt --config "$new" --adapter caddyfile 2>&1 >/dev/null)"; then
  rm -f "$new" "$backup"
  stop "Caddy rejected the change. Your sites are untouched. $problem"
fi
cat "$new" > "$conf"
rm -f "$new"
if ! systemctl reload caddy; then
  cat "$backup" > "$conf"
  stop "Caddy would not load the change, so the old config was put back. Your sites keep running."
fi

echo "== waiting for the HTTPS certificate (up to 2 minutes)"
status() { curl -s -m 10 -o /dev/null -w '%{http_code}' --resolve "$1:443:127.0.0.1" "https://$1/" || true; }
for _ in $(seq 1 40); do [[ "$(status "$domain")" == 200 ]] && break; sleep 3; done
if [[ "$(status "$domain")" != 200 ]]; then
  journalctl -u caddy --no-pager -n 300 2>/dev/null | grep -F "$domain" | cut -c1-400 | tail -4 || true
  stop "Expected the page to open, got HTTP $(status "$domain")."
fi
echo
echo "Public, no password:  https://$domain"
