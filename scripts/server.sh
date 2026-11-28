#!/usr/bin/env bash
# scripts/server.sh: start, stop and list rewrite servers, one per paper.
# The Makefile's start / stop / restart / status / open / logs targets call it.
#
# A server holds one open paper at a time, so working on two papers at once
# means two servers, each on its own port (127.0.0.1:8765, 8766, ...) and in
# its own browser tab. Each server's pid and log live under .run/ in this repo
# (server-<port>.pid, server-<port>.log; gitignored), never in a global path.
#
#   server.sh start   [REPO] [PORT]  start a server for REPO on PORT, or on the
#                                    first free port from 8765. If a running
#                                    server already has REPO open, its page is
#                                    opened instead (two servers must not share
#                                    a paper: they would compile into the same
#                                    build folder). Without REPO, macOS shows a
#                                    Finder folder picker (Cancel = choose the
#                                    paper in the UI).
#   server.sh stop    [REPO] [PORT]  stop the server on PORT, or the one with
#                                    REPO open, or (neither given) every server.
#   server.sh restart [REPO] [PORT]  stop and start again, same paper and port
#                                    (nothing running: like start).
#   server.sh status                 list the running servers and their papers.
#   server.sh open    [REPO] [PORT]  open the page of the chosen server(s).
#   server.sh logs    [REPO] [PORT]  follow one server's log.
#
# REPO may start with ~ and may be relative. An empty argument means "not given".
set -u

# A relative REPO is relative to where the command was run, not to this repo.
CALLER_DIR=$PWD
cd "$(dirname "$0")/.." || exit 1
RUN=.run
FIRST_PORT=8765
LAST_PORT=8799

# `open` on macOS, xdg-open / wslview elsewhere. REWRITE_OPEN=true opens nothing (tests).
OPEN=${REWRITE_OPEN:-$(command -v open || command -v wslview || command -v xdg-open || echo true)}

url_of() { echo "http://127.0.0.1:$1"; }
pid_file() { echo "$RUN/server-$1.pid"; }
log_file() { echo "$RUN/server-$1.log"; }
# The paper the server on that port was started with (a fallback for repo_of).
repo_file() { echo "$RUN/server-$1.repo"; }

# The ports of the servers started from here that are still alive (a stale
# pid file, left by a crash or a reboot, is removed).
running_ports() {
  local f port
  for f in "$RUN"/server-*.pid; do
    [ -f "$f" ] || continue
    port=${f##*/server-}
    port=${port%.pid}
    if kill -0 "$(cat "$f")" 2>/dev/null; then echo "$port"; else rm -f "$f" "$(repo_file "$port")"; fi
  done | sort -n
}

# The paper the server on port $1 has open (absolute path), or nothing. /api/health can
# take several seconds (it probes docker, up to 10 s), so allow for that; if it still does
# not answer, fall back to the paper the server was started with.
repo_of() {
  local health
  if health=$(curl -sf --max-time 15 "$(url_of "$1")/api/health"); then
    echo "$health" | sed -n 's/.*"repo":"\([^"]*\)".*/\1/p'
  elif [ -f "$(repo_file "$1")" ]; then
    cat "$(repo_file "$1")"
  fi
}

# True when something (a rewrite server or any other program) listens on port $1.
port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

# Absolute physical path of the folder $1 (~ expanded), as the server reports it.
abs_dir() {
  local dir="${1/#\~/$HOME}"
  (cd "$CALLER_DIR" 2>/dev/null && cd "$dir" 2>/dev/null && pwd -P)
}

# The port of the running server that has paper $1 open, or nothing.
port_with_repo() {
  local port
  for port in $(running_ports); do
    if [ "$(repo_of "$port")" = "$1" ]; then echo "$port"; return; fi
  done
}

# The servers a stop / open / logs / restart is about: PORT if given, else the
# one with REPO open, else every running server.
targets() {
  local repo="$1" port="$2" dir
  if [ -n "$port" ]; then echo "$port"; return; fi
  if [ -n "$repo" ]; then
    dir=$(abs_dir "$repo") || { echo "no such folder: $repo" >&2; return 1; }
    port=$(port_with_repo "$dir")
    [ -n "$port" ] || { echo "no running server has $dir open" >&2; return 1; }
    echo "$port"
    return
  fi
  running_ports
}

stop_port() {
  local port="$1" pid
  local pidf
  pidf=$(pid_file "$port")
  if [ ! -f "$pidf" ]; then echo "nothing running on $(url_of "$port")"; return; fi
  pid=$(cat "$pidf")
  if kill -0 "$pid" 2>/dev/null; then
    # The pid is `uv run`'s; its child is the Python server.
    pkill -TERM -P "$pid" 2>/dev/null
    kill -TERM "$pid" 2>/dev/null
    for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.25; done
    if kill -0 "$pid" 2>/dev/null; then pkill -KILL -P "$pid" 2>/dev/null; kill -KILL "$pid" 2>/dev/null; fi
    echo "stopped $(url_of "$port") (pid $pid)"
  else
    echo "not running on $(url_of "$port") (stale pid file)"
  fi
  rm -f "$pidf" "$(repo_file "$port")"
}

# Start a server for folder $1 (may be empty: the UI then asks) on port $2.
launch() {
  local dir="$1" port="$2" pidf logf
  pidf=$(pid_file "$port")
  logf=$(log_file "$port")
  if [ -n "$dir" ]; then
    # Idempotent: adds missing .rewrite/ files, never overwrites.
    (cd backend && uv run rewrite init "$dir" > /dev/null) || { echo "rewrite init $dir failed"; return 1; }
    set -- --repo "$dir"
  else
    set --
  fi
  mkdir -p "$RUN"
  (cd backend && exec uv run rewrite serve "$@" --port "$port") > "$logf" 2>&1 < /dev/null &
  echo $! > "$pidf"
  if [ -n "$dir" ]; then echo "$dir" > "$(repo_file "$port")"; else rm -f "$(repo_file "$port")"; fi
  for _ in $(seq 1 40); do curl -sf "$(url_of "$port")/api/health" > /dev/null && break; sleep 0.5; done
  if ! curl -sf "$(url_of "$port")/api/health" > /dev/null || ! kill -0 "$(cat "$pidf")" 2>/dev/null; then
    echo "server did not come up; see $logf"
    tail -20 "$logf"
    rm -f "$pidf" "$(repo_file "$port")"
    return 1
  fi
  echo "rewrite is running on $(url_of "$port") for ${dir:-(no paper yet: choose it in the page)} (pid $(cat "$pidf"), log $logf)"
  "$OPEN" "$(url_of "$port")"
}

cmd_start() {
  local repo="$1" port="$2" dir="" open_port
  if [ ! -f frontend/dist/index.html ]; then
    echo "frontend/dist is missing; run make setup (or make build) first"
    return 2
  fi
  if [ -z "$repo" ] && command -v osascript > /dev/null 2>&1; then
    echo "no REPO given: pick the paper folder in the Finder dialog (Cancel = choose it in the page)"
    repo=$(osascript -e 'POSIX path of (choose folder with prompt "rewrite: choose the paper repo to open")' 2>/dev/null | sed 's:/$::')
  fi
  if [ -n "$repo" ]; then
    dir=$(abs_dir "$repo") || { echo "no such folder: $repo"; return 2; }
    open_port=$(port_with_repo "$dir")
    if [ -n "$open_port" ]; then
      echo "$dir is already open on $(url_of "$open_port"); opening it"
      "$OPEN" "$(url_of "$open_port")"
      return 0
    fi
  fi
  if [ -n "$port" ]; then
    if [ -f "$(pid_file "$port")" ] && kill -0 "$(cat "$(pid_file "$port")")" 2>/dev/null; then
      echo "a server already runs on $(url_of "$port") with $(repo_of "$port"); leave out PORT to get a free one, or make restart PORT=$port"
      return 2
    fi
    if port_in_use "$port"; then
      echo "something else already listens on port $port; pick another PORT"
      return 2
    fi
  else
    port=$FIRST_PORT
    while port_in_use "$port" || [ -f "$(pid_file "$port")" ]; do
      if [ -f "$(pid_file "$port")" ] && ! kill -0 "$(cat "$(pid_file "$port")")" 2>/dev/null; then
        rm -f "$(pid_file "$port")" # stale
        continue
      fi
      port=$((port + 1))
      if [ "$port" -gt "$LAST_PORT" ]; then
        echo "no free port between $FIRST_PORT and $LAST_PORT"
        return 2
      fi
    done
  fi
  launch "$dir" "$port"
}

cmd_stop() {
  local ports port
  ports=$(targets "$1" "$2") || return 1
  if [ -z "$ports" ]; then echo "not running"; return 0; fi
  for port in $ports; do stop_port "$port"; done
}

cmd_restart() {
  local ports port dir
  # Nothing to restart (no server at all, or none with REPO open): start one.
  ports=$(targets "$1" "$2" 2>/dev/null) || ports=""
  if [ -z "$ports" ]; then cmd_start "$1" "$2"; return; fi
  for port in $ports; do
    # PORT given but nothing of ours runs there: a plain start (which checks the port).
    if ! running_ports | grep -qx "$port"; then cmd_start "$1" "$port" || return 1; continue; fi
    dir=$(repo_of "$port")
    stop_port "$port"
    launch "$dir" "$port" || return 1
  done
}

cmd_status() {
  local ports port dir
  ports=$(running_ports)
  if [ -z "$ports" ]; then echo "not running"; return 0; fi
  for port in $ports; do
    dir=$(repo_of "$port")
    echo "$(url_of "$port")  pid $(cat "$(pid_file "$port")")  ${dir:-(no paper open)}"
  done
}

cmd_open() {
  local ports port
  ports=$(targets "$1" "$2") || return 1
  if [ -z "$ports" ]; then echo "not running; make start REPO=<paper> starts one"; return 1; fi
  for port in $ports; do "$OPEN" "$(url_of "$port")"; done
}

cmd_logs() {
  local ports
  ports=$(targets "$1" "$2") || return 1
  if [ -z "$ports" ]; then
    echo "not running"
    return 1
  fi
  if [ "$(echo "$ports" | wc -l)" -gt 1 ]; then
    echo "several servers run; choose one with PORT=... or REPO=...:"
    cmd_status
    return 2
  fi
  tail -f "$(log_file "$ports")"
}

command="${1:-}"
repo_arg="${2:-}"
port_arg="${3:-}"
case "$command" in
  start) cmd_start "$repo_arg" "$port_arg" ;;
  stop) cmd_stop "$repo_arg" "$port_arg" ;;
  restart) cmd_restart "$repo_arg" "$port_arg" ;;
  status) cmd_status ;;
  open) cmd_open "$repo_arg" "$port_arg" ;;
  logs) cmd_logs "$repo_arg" "$port_arg" ;;
  *)
    sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
