#!/bin/bash
# Moves a Claude Code chat into another project's history, so `claude --resume` in that
# project finds it. Part of the session-sort skill; also run by a SessionEnd hook.
#
#   move-chat.sh queue <session-id> <target-folder>
#       Remembers the move. Works for a running chat: it moves once that chat has ended.
#   move-chat.sh run
#       Moves every queued chat that is no longer running, then forgets it.
#   move-chat.sh now <session-id> <target-folder>
#       queue + run (moves at once if that chat is not running).
#   move-chat.sh after-exit
#       For a SessionEnd hook: waits in the background for this Claude process to exit,
#       then runs the queue. Returns at once.
#   move-chat.sh where <session-id>
#       Prints the history folder that holds the chat now.
#
# Folders listed in <config>/session-sort.skip (one absolute path per line) are never moved
# into or out of. Exit 3: the target is a skipped folder. Exit 2: bad input.
set -u
CONFIG="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
PROJECTS="$CONFIG/projects"
QUEUE="$CONFIG/session-moves.tsv"
LOG="$CONFIG/session-moves.log"
SKIP="$CONFIG/session-sort.skip"
SELF="$0"

# Claude names a folder's history after its path, with every other character as "-".
slug() { printf '%s' "$1" | sed 's/[^A-Za-z0-9]/-/g'; }
log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$LOG"; }

# True when the folder is, or is inside, a folder in the skip file.
is_skipped() {
  local s
  [ -f "$SKIP" ] || return 1
  while IFS= read -r s; do
    s="${s%/}"; [ -n "$s" ] || continue
    case "$1" in "$s"|"$s/"*) return 0;; esac
  done < "$SKIP"
  return 1
}

# True when a history folder belongs to a skipped folder or one inside it.
history_skipped() {
  local s h
  [ -f "$SKIP" ] || return 1
  h=$(basename "$1")
  while IFS= read -r s; do
    s="${s%/}"; [ -n "$s" ] || continue
    case "$h" in "$(slug "$s")"|"$(slug "$s")"-*) return 0;; esac
  done < "$SKIP"
  return 1
}

# True while a Claude process for this session id is running.
is_live() {
  local s pid
  for s in "$CONFIG"/sessions/*.json; do
    [ -f "$s" ] || continue
    pid=$(basename "$s" .json)
    kill -0 "$pid" 2>/dev/null && grep -q "$1" "$s" && return 0
  done
  return 1
}

find_chat() { ls "$PROJECTS"/*/"$1".jsonl 2>/dev/null | head -1; }

move_one() {
  local id="$1" target="${2%/}" src from dest
  src=$(find_chat "$id")
  [ -n "$src" ] || { log "skip $id: no transcript found"; return 0; }
  from=$(dirname "$src")
  dest="$PROJECTS/$(slug "$target")"
  [ "$from" = "$dest" ] && { log "skip $id: already in $target"; return 0; }
  history_skipped "$from" && { log "skip $id: its history is in a skipped folder"; return 0; }
  mkdir -p "$dest"
  if [ -e "$dest/$id.jsonl" ]; then log "skip $id: $dest already has it"; return 0; fi
  mv "$src" "$dest/" || return 1
  [ -d "$from/$id" ] && mv "$from/$id" "$dest/"
  log "moved $id: $(basename "$from") -> $(basename "$dest")"
  echo "moved $id -> $target"
}

case "${1:-}" in
  queue|now)
    id="${2:-}"; target="${3:-}"
    [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "bad session id: $id" >&2; exit 2; }
    [ -d "$target" ] || { echo "no such folder: $target" >&2; exit 2; }
    target=$(cd "$target" && pwd -P)
    is_skipped "$target" && { echo "skipped folder (see $SKIP): not moved" >&2; exit 3; }
    touch "$QUEUE"
    grep -v "^$id	" "$QUEUE" > "$QUEUE.tmp"; mv "$QUEUE.tmp" "$QUEUE"
    printf '%s\t%s\n' "$id" "$target" >> "$QUEUE"
    if [ "$1" = now ] || ! is_live "$id"; then
      "$SELF" run
      is_live "$id" && echo "queued: moves to $target after that chat ends"
    else
      echo "queued: moves to $target after this chat ends"
    fi
    ;;
  run)
    [ -s "$QUEUE" ] || exit 0
    : > "$QUEUE.keep"
    while IFS=$'\t' read -r id target; do
      [ -n "$id" ] || continue
      if is_live "$id"; then printf '%s\t%s\n' "$id" "$target" >> "$QUEUE.keep"; continue; fi
      move_one "$id" "$target" || printf '%s\t%s\n' "$id" "$target" >> "$QUEUE.keep"
    done < "$QUEUE"
    mv "$QUEUE.keep" "$QUEUE"
    ;;
  after-exit)
    [ -s "$QUEUE" ] || exit 0
    pid="${CLAUDE_PID:-$PPID}"
    nohup bash -c "for i in \$(seq 1 120); do kill -0 $pid 2>/dev/null || break; sleep 1; done; sleep 1; '$SELF' run" >/dev/null 2>&1 &
    exit 0
    ;;
  where)
    src=$(find_chat "${2:-x}")
    if [ -n "$src" ]; then basename "$(dirname "$src")"; else echo "not found" >&2; exit 2; fi ;;
  *)
    sed -n '2,18p' "$0" >&2; exit 64 ;;
esac
