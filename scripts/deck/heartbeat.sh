#!/bin/bash
# Swarm Galaxy Deck heartbeat + Gravity Engine native worker liveness (GE-073).
# Every 30s tick (or one tick with --once):
#   - machine-heartbeat.json: always fresh machine metrics (at=now) + worker_online.
#   - heartbeat.json: board-facing liveness. While the native GE worker answers
#     health with the expected environment id: at=now and worker{online:true,...}.
#     Otherwise: at=0 + last_online_at + worker{online:false,checked_at}, so the
#     board's freshness check (now - at <= 90s; deck_lane.fresh) is false.
# State (last_online_at, online) lives in ge-heartbeat-state.json; only worker
# online/offline transitions are appended to ge-heartbeat.log. No secrets logged.
set -u

GALAXY_DIR="${GE_GALAXY_DIR:-$HOME/galaxy}"
HEALTH_URL="${GE_HEALTH_URL:-http://127.0.0.1:3774/.well-known/t3/environment}"
HB_OUT="${GE_HEARTBEAT_OUT:-$GALAXY_DIR/heartbeat.json}"
MACHINE_OUT="${GE_MACHINE_HEARTBEAT_OUT:-$GALAXY_DIR/machine-heartbeat.json}"
STATE_OUT="${GE_WORKER_STATE_OUT:-$GALAXY_DIR/ge-heartbeat-state.json}"
ENV_ID_FILE="${GE_ENV_ID_FILE:-$GALAXY_DIR/ge-home/userdata/environment-id}"
TRANSITION_LOG="${GE_HEARTBEAT_LOG:-$GALAXY_DIR/ge-heartbeat.log}"
WORKER_URL="${GE_WORKER_URL:-${HEALTH_URL%/.well-known/t3/environment}}"

ONCE=0
[ "${1:-}" = "--once" ] && ONCE=1

mkdir -p "$(dirname "$HB_OUT")" "$(dirname "$MACHINE_OUT")" "$(dirname "$STATE_OUT")" "$(dirname "$TRANSITION_LOG")" 2>/dev/null || true

prev_idle=0
prev_tot=0
prev_online=0
prev_last=0

# Load persisted worker state once at start; keep it in memory across ticks.
if [ -f "$STATE_OUT" ]; then
  state_last=$(sed -n 's/.*"last_online_at"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$STATE_OUT" 2>/dev/null | head -1)
  [ -n "$state_last" ] || state_last=0
  prev_last="$state_last"
  if grep -q '"online"[[:space:]]*:[[:space:]]*true' "$STATE_OUT" 2>/dev/null; then
    prev_online=1
  fi
fi

json_safe() { printf '%s' "${1:-}" | tr -d '"\\\n\r' | cut -c1-120; }

worker_pid_for_port() {
  local port=$1 pid=""
  port=$(printf '%s' "$port" | tr -cd '0-9')
  [ -n "$port" ] || return 0
  if command -v ss >/dev/null 2>&1; then
    pid=$(ss -ltnpH "sport = :$port" 2>/dev/null | sed -n 's/.*pid=\([0-9][0-9]*\).*/\1/p' | head -1)
  fi
  printf '%s' "$pid"
}

write_state() {
  local online=$1 last=$2
  printf '{"last_online_at":%s,"online":%s}\n' "$last" "$online" > "$STATE_OUT.tmp.$$" && mv "$STATE_OUT.tmp.$$" "$STATE_OUT"
}

log_transition() {
  printf '[%s] %s\n' "$(date -Is)" "$*" >> "$TRANSITION_LOG"
}

tick() {
  local now cap st ac free total ram ramt rampct rampct2 cpu health_json env_id health_env
  local online=false version="" label="" pid="" last_online_at

  now=$(date +%s)

  # --- existing machine metrics (same fields/semantics as before) ---
  cap=$(cat /sys/class/power_supply/BAT1/capacity 2>/dev/null || echo -1)
  st=$(cat /sys/class/power_supply/BAT1/status 2>/dev/null || echo unknown)
  ac=$(cat /sys/class/power_supply/ACAD/online 2>/dev/null || echo 0)
  free=$(df -BG /home | tail -1 | awk '{print $4}' | tr -d G)
  total=$(df -BG /home | tail -1 | awk '{print $2}' | tr -d G)
  ram=$(free -m | awk '/Mem:/ {print $7}')
  ramt=$(free -m | awk '/Mem:/ {print $2}')
  rampct=0; [ "$ramt" -gt 0 ] && rampct=$(( 100 * (ramt - ram) / ramt ))
  local swap_used_mb swap_total_mb heavy_lock=false
  swap_total_mb=$(free -m | awk '/Swap:/ {print $2+0}')
  swap_used_mb=$(free -m | awk '/Swap:/ {print $3+0}')
  [ -n "$swap_total_mb" ] || swap_total_mb=0
  [ -n "$swap_used_mb" ] || swap_used_mb=0
  if [ -e "$GALAXY_DIR/heavy-job.lock" ]; then
    if ! flock -n "$GALAXY_DIR/heavy-job.lock" true 2>/dev/null; then
      heavy_lock=true
    fi
  fi
  read -r _ u n s idle iowait irq softirq steal _g _gn < /proc/stat
  local tot=$((u + n + s + idle + iowait + irq + softirq + steal))
  cpu=0
  if [ "$prev_tot" -gt 0 ]; then
    local di=$((idle - prev_idle)) dt=$((tot - prev_tot))
    [ "$dt" -gt 0 ] && cpu=$(( 100 * (dt - di) / dt ))
  fi
  prev_idle=$idle; prev_tot=$tot
  local steam apps
  steam=$(pgrep -c steam 2>/dev/null || true)
  apps=$(ls ~/.local/share/Steam/steamapps/appmanifest_*.acf 2>/dev/null | wc -l)

  # --- Gravity Engine native worker health (env id must match) ---
  env_id=$(tr -d '[:space:]' 2>/dev/null < "$ENV_ID_FILE" || true)
  health_json=$(curl -fsS -m 2 "$HEALTH_URL" 2>/dev/null || true)
  if [ -n "$health_json" ] && [ -n "$env_id" ]; then
    health_json=$(printf '%s' "$health_json" | tr -d '\n\r')
    health_env=$(printf '%s' "$health_json" | sed -n 's/.*"environmentId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
    if [ "$health_env" = "$env_id" ]; then
      online=true
      version=$(printf '%s' "$health_json" | sed -n 's/.*"serverVersion"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
      label=$(printf '%s' "$health_json" | sed -n 's/.*"label"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
      version=$(json_safe "${version:-unknown}")
      label=$(json_safe "${label:-unknown}")
      local port
      port=$(printf '%s' "$WORKER_URL" | sed -n 's#^[a-zA-Z]*://[^/:]*:\([0-9][0-9]*\).*#\1#p')
      pid=$(worker_pid_for_port "${port:-80}")
    fi
  fi

  # --- state + transitions ---
  if [ "$online" = true ]; then
    last_online_at=$now
    write_state true "$now"
    if [ "$prev_online" != "1" ]; then
      log_transition "worker online: environment_id=$env_id version=$version label=$label url=$WORKER_URL pid=${pid:-unknown}"
    fi
    prev_online=1
    prev_last=$now
  else
    last_online_at=$prev_last
    write_state false "$prev_last"
    if [ "$prev_online" = "1" ]; then
      log_transition "worker offline: health check failed or environment id mismatch at $HEALTH_URL (last_online_at=$prev_last)"
    fi
    prev_online=0
  fi

  # --- machine-heartbeat.json: ALWAYS fresh (at=now), includes worker_online ---
  local mtmp="$MACHINE_OUT.tmp.$$"
  printf '{"at": %s, "host": "steamdeck", "worker_online": %s, "battery": %s, "power": "%s", "ac": %s, "disk_free_gb": %s, "disk_total_gb": %s, "ram_avail_mb": %s, "ram_total_mb": %s, "ram_pct": %s, "swap_used_mb": %s, "swap_total_mb": %s, "heavy_lock": %s, "cpu": %s, "steam_procs": %s, "steam_apps": %s}\n' \
    "$now" "$online" "$cap" "$st" "$ac" "$free" "$total" "$ram" "$ramt" "$rampct" "$swap_used_mb" "$swap_total_mb" "$heavy_lock" "$cpu" "${steam:-0}" "$apps" \
    > "$mtmp" && mv "$mtmp" "$MACHINE_OUT"

  # --- heartbeat.json: fresh only while worker is online, otherwise at=0 ---
  local htmp="$HB_OUT.tmp.$$"
  if [ "$online" = true ]; then
    printf '{"at": %s, "battery": %s, "power": "%s", "ac": %s, "disk_free_gb": %s, "disk_total_gb": %s, "ram_avail_mb": %s, "ram_total_mb": %s, "ram_pct": %s, "swap_used_mb": %s, "swap_total_mb": %s, "heavy_lock": %s, "cpu": %s, "steam_procs": %s, "steam_apps": %s, "host": "steamdeck", "worker": {"online": true, "kind": "gravity-engine-native", "url": "%s", "environment_id": "%s", "version": "%s", "label": "%s", "pid": %s}}\n' \
      "$now" "$cap" "$st" "$ac" "$free" "$total" "$ram" "$ramt" "$rampct" "$swap_used_mb" "$swap_total_mb" "$heavy_lock" "$cpu" "${steam:-0}" "$apps" \
      "$WORKER_URL" "$env_id" "$version" "$label" "${pid:-null}" \
      > "$htmp" && mv "$htmp" "$HB_OUT"
  else
    printf '{"at": 0, "last_online_at": %s, "battery": %s, "power": "%s", "ac": %s, "disk_free_gb": %s, "disk_total_gb": %s, "ram_avail_mb": %s, "ram_total_mb": %s, "ram_pct": %s, "swap_used_mb": %s, "swap_total_mb": %s, "heavy_lock": %s, "cpu": %s, "steam_procs": %s, "steam_apps": %s, "host": "steamdeck", "worker": {"online": false, "kind": "gravity-engine-native", "url": "%s", "checked_at": %s}}\n' \
      "$last_online_at" "$cap" "$st" "$ac" "$free" "$total" "$ram" "$ramt" "$rampct" "$swap_used_mb" "$swap_total_mb" "$heavy_lock" "$cpu" "${steam:-0}" "$apps" \
      "$WORKER_URL" "$now" \
      > "$htmp" && mv "$htmp" "$HB_OUT"
  fi
}

if [ "$ONCE" -eq 1 ]; then
  tick
  exit 0
fi

while true; do
  tick
  sleep 30
done
