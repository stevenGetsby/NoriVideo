#!/usr/bin/env bash
# Daily safe disk & image maintenance for LanMiaoTV / NoriVideo.
# Keeps recent legacy directories and all retained release trees. The protected list
# comes from verified acceptance order, never from a release directory timestamp.
# rollback images (+ latest, base-*, and in-use images), prunes dangling images and
# Docker build cache >72h, and logs disk + memory status to /var/log/norivideo-disk-check.log.
# NEVER touches /data/mysql-data, /opt/norivideo/.env, or /opt/norivideo/data/services.prod.json.
set -euo pipefail

LOG="/var/log/norivideo-disk-check.log"
TS="$(date '+%Y-%m-%d %H:%M:%S')"
KEEP_COUNT=5
KEEP_IMAGES=3

# Serialize with accept. Missing, corrupt or incomplete retention state must fail closed.
exec 8>/run/norivideo-cleanup.lock
flock -n 8 || exit 0
mountpoint -q /data || { logger -p user.crit -t norivideo-disk 'Missing data mount, skipping cleanup'; exit 1; }
protected=$(/usr/local/sbin/norivideo-build-space protected)
[[ -n "$protected" ]] || exit 1

prune_keep_newest() {
  local dir="$1"
  [ -d "$dir" ] || return 0
  local entries
  entries=$(ls -1dt "$dir"/*/ 2>/dev/null || true)
  local idx=0
  while IFS= read -r entry; do
    [ -n "$entry" ] || continue
    idx=$((idx + 1))
    local name=${entry%/}
    name=${name##*/}
    if grep -Fxq -- "$name" <<< "$protected"; then continue; fi
    if [ "$idx" -le "$KEEP_COUNT" ]; then
      if [ "$dir" = "/opt/norivideo/releases" ]; then
        rm -rf "${entry}build/app" "${entry}build/artifacts" "${entry}artifacts"
      fi
      continue
    fi
    rm -rf "$entry"
    echo "[$TS] pruned $entry" >> "$LOG"
  done <<< "$entries"
}

prune_old_release_images() {
  # Collect image IDs used by existing containers so we never remove an active image.
  local active_ids
  active_ids=$(docker ps -a --format '{{.Image}}' | xargs -r docker image inspect --format '{{.Id}}' 2>/dev/null || true)
  local latest_id
  latest_id=$(docker image inspect --format '{{.Id}}' norivideo:latest 2>/dev/null || true)

  # `docker images` lists newest first; keep the newest KEEP_IMAGES release-* tags.
  local tags
  tags=$(docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^norivideo:release-' || true)
  local idx=0
  while IFS= read -r tag; do
    [ -n "$tag" ] || continue
    idx=$((idx + 1))
    if [ "$idx" -le "$KEEP_IMAGES" ]; then
      continue
    fi
    if grep -Fxq -- "${tag#norivideo:release-}" <<< "$protected"; then continue; fi
    local img_id
    img_id=$(docker image inspect --format '{{.Id}}' "$tag" 2>/dev/null || true)
    if [ -n "$img_id" ] && { [ "$img_id" = "$latest_id" ] || grep -qxF "$img_id" <<< "$active_ids"; }; then
      continue
    fi
    if docker rmi "$tag" >/dev/null 2>&1; then
      echo "[$TS] pruned_image $tag" >> "$LOG"
    fi
  done <<< "$tags"

  docker image prune -f >/dev/null 2>&1 || true
  docker builder prune -af --filter "until=72h" >/dev/null 2>&1 || true
}

prune_keep_newest "/opt/norivideo/backups"
prune_keep_newest "/opt/norivideo/releases"
prune_keep_newest "/opt/norivideo/builds"
prune_old_release_images

ROOT_PCT=$(df --output=pcent / | tail -n 1 | tr -dc '0-9')
DATA_PCT=$(df --output=pcent /data | tail -n 1 | tr -dc '0-9')
ROOT_AVAIL=$(df -h --output=avail / | tail -n 1 | tr -d ' ')
DATA_AVAIL=$(df -h --output=avail /data | tail -n 1 | tr -d ' ')
MEM_AVAIL_MB=$(free -m | awk '/Mem:/ {print $7}')

echo "[$TS] disk_usage root=${ROOT_PCT}% (avail ${ROOT_AVAIL}) data=${DATA_PCT}% (avail ${DATA_AVAIL}) mem_avail=${MEM_AVAIL_MB}MiB" >> "$LOG"
if [ "${ROOT_PCT:-0}" -gt 75 ]; then
  echo "[$TS] WARNING: / usage is ${ROOT_PCT}% (>75%, avail ${ROOT_AVAIL})" >> "$LOG"
fi
if [ "${DATA_PCT:-0}" -gt 75 ]; then
  echo "[$TS] WARNING: /data usage is ${DATA_PCT}% (>75%, avail ${DATA_AVAIL})" >> "$LOG"
fi
if [ "${MEM_AVAIL_MB:-99999}" -lt 2048 ]; then
  echo "[$TS] WARNING: available memory is ${MEM_AVAIL_MB}MiB (<2048MiB)" >> "$LOG"
fi
