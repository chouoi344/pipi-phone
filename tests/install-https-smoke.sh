#!/usr/bin/env bash
# Run on a disposable Ubuntu release runner with Docker, systemd and free ports 80/443.
set -euo pipefail
umask 022
root=$(mktemp -d /opt/pipi-install-check-XXXXXXXX)
git -c safe.directory="$PWD" archive HEAD | tar --no-same-permissions -x -C "$root"
cd "$root"

# Use a local certificate authority. Leave the installer and all Compose files intact.
cat >deploy/Caddyfile <<'CADDY'
{
  admin off
  default_sni 127.0.0.1
}
https://127.0.0.1 {
  tls internal
  reverse_proxy pipi-phone:8000
}
CADDY
export PIPI_PUBLIC_IP=127.0.0.1 PIPI_ACME_DIRECTORY=https://localhost/test
export CURL_CA_BUNDLE="$root/test-ca.crt"
python3 scripts/install-https.py &
installer=$!
while kill -0 "$installer" 2>/dev/null; do
  proxy=$(docker compose -f compose.yaml -f compose.https.yaml ps -q pipi-https 2>/dev/null || true)
  if [[ -n "$proxy" ]] && docker cp "$proxy:/data/caddy/pki/authorities/local/root.crt" "$CURL_CA_BUNDLE" 2>/dev/null; then
    break
  fi
  sleep 1
done
wait "$installer"

# Ask the same authenticated endpoint the About page uses, through the HTTPS proxy.
origin=https://127.0.0.1
password=$(openssl rand -hex 20)
docker compose exec -T pipi-phone sh -c 'test ! -e /app/data/setup-token.txt'
curl -fsS "$origin/api/status" |
  python3 -c 'import json,sys; status=json.load(sys.stdin); assert status["setupRequired"] and "setupTokenRequired" not in status'
printf '{"displayName":"Install check","password":"%s"}' "$password" |
curl -fsS -c "$root/test.cookies" -H "Origin: $origin" -H 'Content-Type: application/json' \
  --data-binary @- "$origin/api/setup" >/dev/null
unset password
curl -fsS -b "$root/test.cookies" "$origin/api/updates/status" |
  python3 -c 'import json,sys; result=json.load(sys.stdin); assert result["workerAvailable"] and result["canUpdate"], result'

# A separate release tree upgrades the systemd worker of an extracted, non-Git
# deployment without changing the application container, session or data volume.
release=$(mktemp -d /opt/pipi-release-worker-XXXXXXXX)
install -d "$release/scripts" "$release/lib"
install -m 0644 scripts/install-https.py scripts/compose-updater.cjs "$release/scripts/"
install -m 0644 lib/updates.cjs "$release/lib/"
install -m 0644 package.json "$release/"
cid=$(docker compose ps -q pipi-phone)
project=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$cid")
python3 "$release/scripts/install-https.py" --upgrade-from-release "$root"
systemctl show "pipi-phone-updater-$project.service" -p ExecStart --value | grep -F '/release-workers/'
test "$cid" = "$(docker compose ps -q pipi-phone)"
curl -fsS -b "$root/test.cookies" "$origin/api/updates/status" |
  python3 -c 'import json,sys; result=json.load(sys.stdin); assert result["workerAvailable"] and result["canUpdate"], result'
