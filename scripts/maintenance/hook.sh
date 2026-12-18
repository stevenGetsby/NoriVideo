#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
  finish|success)
    for service in nori-app norivideo-admin-1; do
      test "$(docker inspect -f '{{.State.Health.Status}}' "$service")" = healthy
      docker exec "$service" node ./fixed-tos-config-guard.mjs --runtime >/dev/null
    done
    curl --max-time 10 -fsS https://lanmiaoai.com/api/system/availability | grep -Eq '"phase":"(normal|drain|notice|offline)"'
    curl --max-time 10 -fsS https://lanmiaoai.com:8080/zh/admin/signin -o /dev/null
    ;;
  drain|ready|failed|rollback|release) ;;
  *) exit 2;;
esac
docker exec -i nori-app node - "$@" <release.cjs
