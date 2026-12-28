#!/usr/bin/env bash
# Sobe a imagem como em produção e confere o essencial: saudável, front, manifest e API protegida.
# Uso: scripts/smoke.sh <imagem>. O container `smoke` fica de pé para o CI ler o log se algo falhar.
set -euo pipefail

imagem="${1:?uso: scripts/smoke.sh <imagem>}"
porta="${SMOKE_PORTA:-8000}"
url="http://127.0.0.1:$porta"

docker run -d --name smoke -e SESSION_SECRET="$(openssl rand -hex 32)" -e INVITE_CODE=ci \
  --tmpfs /data:uid=10001 -p "127.0.0.1:$porta:8000" --read-only --tmpfs /tmp --cap-drop ALL "$imagem" >/dev/null

for _ in $(seq 1 30); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' smoke)" = healthy ] && break
  sleep 1
done
docker inspect -f '{{.State.Health.Status}}' smoke | grep -qx healthy || { echo "não ficou saudável"; exit 1; }
curl -fsS "$url/" | grep '<div id="root">' >/dev/null || { echo "o front não abriu"; exit 1; }
curl -fsS "$url/manifest.webmanifest" | grep '"standalone"' >/dev/null || { echo "sem manifest"; exit 1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' "$url/api/me")" = 401 ] || { echo "API sem proteção"; exit 1; }
echo "smoke ok"
