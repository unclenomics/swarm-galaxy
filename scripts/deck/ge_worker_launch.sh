#!/bin/bash
set -u

health_url="${GE_HEALTH_URL:-http://127.0.0.1:3774/.well-known/t3/environment}"
environment_id_file="${GE_ENV_ID_FILE:-$HOME/galaxy/ge-home/userdata/environment-id}"
game_id="${GE_GAMEID:-15838736362770530304}"
steam_bin="${GE_STEAM_BIN:-/usr/bin/steam}"
steam_config="${GE_STEAM_CONFIG:-$HOME/.steam}"
proc_root="${GE_PROC_ROOT:-/proc}"
appimage="${GE_APPIMAGE:-$HOME/galaxy/apps/GravityEngine.AppImage}"
poll="${GE_POLL_SECS:-2}"
steam_wait="${GE_STEAM_WAIT_SECS:-180}"
launch_wait="${GE_HEALTH_WAIT_SECS:-90}"

# The service belongs to the graphical session. Let the next session start a new launcher.
trap 'exit 0' TERM

expected_id=$(tr -d '[:space:]' < "$environment_id_file") || exit 1
if [[ -z "$expected_id" ]]; then
  echo 'Deck worker identity is missing' >&2
  exit 1
fi

# 0: linked worker; 1: down; 2: listener with a different or unrecognized identity.
probe() {
  local description
  description=$(curl -fsS -m 2 "$health_url" 2>/dev/null) || return 1
  python3 -c 'import json, sys
try:
    matches = json.load(sys.stdin)["environmentId"] == sys.argv[1]
except (ValueError, KeyError, TypeError):
    matches = False
sys.exit(0 if matches else 2)' "$expected_id" <<< "$description"
}

steam_ready() {
  local fd
  read -r steam_pid < "$steam_config/steam.pid" || return 1
  [[ "$steam_pid" =~ ^[0-9]+$ && -p "$steam_config/steam.pipe" ]] || return 1
  # A Steam PID can exist before the shortcut IPC is ready, or be stale after a session switch.
  for fd in "$proc_root/$steam_pid/fd/"*; do
    [[ $(readlink "$fd") == "$steam_config/steam.pipe" ]] && return 0
  done
  return 1
}

app_running() {
  local exe command executable
  for exe in "$proc_root"/[0-9]*/exe; do
    executable=$(readlink "$exe" 2>/dev/null) || continue
    case "$executable" in
      "$appimage") return 0 ;;
      */.mount_Gravit*/swarm-galaxy)
        command=$(tr '\0' ' ' < "${exe%/exe}/cmdline" 2>/dev/null) || continue
        # Electron helpers and the embedded server can outlive the main process briefly.
        [[ " $command" == *" --type="* || " $command" == *" --bootstrap-fd "* ]] || return 0
        ;;
    esac
  done
  return 1
}

request_tile() {
  local variable
  unset DISPLAY XAUTHORITY ELECTRON_RUN_AS_NODE
  while IFS= read -r -d '' variable; do
    case "$variable" in
      DISPLAY=*|XAUTHORITY=*) export "$variable" ;;
    esac
  done < "$proc_root/$steam_pid/environ"
  [[ -n "${DISPLAY:-}" ]] || return 1
  timeout 10 "$steam_bin" "steam://rungameid/$game_id"
}

monitor() {
  echo "Deck worker serving as $expected_id"
  while :; do
    sleep "$poll"
    probe && continue
    sleep "$poll"
    probe && continue
    echo 'Deck worker is offline. The Steam tile can open it again.'
    return 0
  done
}

deadline=$((SECONDS + steam_wait))
while (( SECONDS < deadline )); do
  probe
  case $? in
    0) monitor; exit 0 ;;
    2) echo 'Unexpected Deck worker identity on the configured endpoint' >&2; exit 1 ;;
  esac
  if ! app_running && steam_ready; then
    echo "Opening the Gravity Engine Steam tile ($game_id)"
    request_tile || echo 'Steam did not accept the shortcut request' >&2
    break
  fi
  sleep "$poll"
done

deadline=$((SECONDS + launch_wait))
while (( SECONDS < deadline )); do
  probe
  case $? in
    0) monitor; exit 0 ;;
    2) echo 'Unexpected Deck worker identity on the configured endpoint' >&2; exit 1 ;;
  esac
  sleep "$poll"
done

echo 'Deck worker startup timed out' >&2
exit 1
