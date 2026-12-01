#!/bin/bash
# Script tests for flow.py. Opens no chats (FLOW_DRY=1) and uses a throwaway config folder.
#   bash test_flow.sh
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
FLOW="python3 $HERE/flow.py"
T=$(mktemp -d)
export CLAUDE_CONFIG_DIR="$T/config" FLOW_DRY=1 CLAUDE_CODE_SESSION_ID=11111111-1111-1111-1111-111111111111
unset ITERM_SESSION_ID
mkdir -p "$T/proj" "$CLAUDE_CONFIG_DIR"
pass=0; fail=0
ok()   { pass=$((pass+1)); echo "ok   $1"; }
bad()  { fail=$((fail+1)); echo "FAIL $1"; }
has()  { grep -q -- "$2" "$1" && ok "$3" || bad "$3"; }
st()   { sed -n 's/^status: //p' "$1"; }
fill() { python3 - "$1" "$2" "$3" <<'PY'
import sys, re
p, sec, text = sys.argv[1:]
s = open(p).read()
s = re.sub(rf"(^## {re.escape(sec)}\n)(.*?)(?=^## |\Z)", lambda m: m.group(1) + text + "\n\n", s, flags=re.S | re.M)
open(p, "w").write(s)
PY
}

A=$($FLOW new "$T/proj" "Fix login bug" --task "Find and fix the login bug.")
[ -f "$A" ] && ok "new: root note created" || bad "new: root note created"
[ "$(st "$A")" = working ] && ok "new: root is working" || bad "new: root is working"
has "$A" "session: $CLAUDE_CODE_SESSION_ID" "new: root claimed by this session"
has "$T/proj/session-flow-note/INDEX.md" "Fix login bug" "index lists the job"

$FLOW split "$A" >/dev/null 2>&1 && bad "split refused with no subtasks" || ok "split refused with no subtasks"

A1=$($FLOW add "$A" "Find cause" --task "Find the cause.")
A2=$($FLOW add "$A" "Patch and test")
case "$A1" in */1-find-cause/NOTE.md) ok "add: numbered child folder";; *) bad "add: numbered child folder ($A1)";; esac
case "$A2" in */2-patch-and-test/NOTE.md) ok "add: second child is 2";; *) bad "add: second child is 2";; esac
[ "$(st "$A1")" = pending ] && ok "add: child is pending" || bad "add: child is pending"

out=$($FLOW split "$A")
echo "$out" | grep -q "DRY open (start): $A1" && ok "split opens first child A1" || bad "split opens first child A1: $out"
[ "$(st "$A")" = waiting ] && ok "split: root waits" || bad "split: root waits"

$FLOW finish "$A" >/dev/null 2>&1 && bad "parent finish refused with open children" || ok "parent finish refused with open children"

# A1 runs as its own session and splits again.
export CLAUDE_CODE_SESSION_ID=22222222-2222-2222-2222-222222222222
$FLOW claim "$A1" >/dev/null
[ "$(st "$A1")" = working ] && ok "claim: A1 working" || bad "claim: A1 working"
A11=$($FLOW add "$A1" "Read logs"); A12=$($FLOW add "$A1" "Reproduce")
$FLOW split "$A1" | grep -q "DRY open (start): $A11" && ok "A1 split opens A11" || bad "A1 split opens A11"

# Two children can't run at once.
export CLAUDE_CODE_SESSION_ID=33333333-3333-3333-3333-333333333333
$FLOW claim "$A11" >/dev/null
$FLOW split "$A1" >/dev/null 2>&1 && bad "second split refused while A11 runs" || ok "second split refused while A11 runs"

$FLOW finish "$A11" >/dev/null 2>&1 && bad "finish refused with empty Result" || ok "finish refused with empty Result"
fill "$A11" Result "Logs show a null token."
fill "$A11" "Gist out" "Token is null after refresh."
out=$($FLOW finish "$A11")
echo "$out" | grep -q "DRY open (start): $A12" && ok "A11 finish opens A12" || bad "A11 finish opens A12: $out"
echo "$out" | grep -q "DRY retire: 33333333" && ok "A11 finish retires its session" || bad "A11 finish retires its session"
rt() { python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; flow.mode = lambda: '$1'; flow.retire('33333333-3333-3333-3333-333333333333', 'TAB', auto_exit=$2)"; }
rt terminal False | grep -q "Type /exit to close this chat" && ok "terminal finish asks the user to /exit" || bad "terminal finish asks the user to /exit"
rt manual False | grep -q "You can delete this chat now" && ok "desktop finish asks the user to delete" || bad "desktop finish asks the user to delete"
rt terminal True | grep -q "MANUAL STEP" && bad "relay in terminal exits by itself" || ok "relay in terminal exits by itself"
has "$A12" "Token is null after refresh." "gist passed A11 -> A12"
has "$A1" "1.1 Read logs" "A11 result rolled up into A1"

$FLOW relay "$A1" >/dev/null 2>&1 && bad "relay refused for A1 (live branches)" || ok "relay refused for A1 (live branches)"

export CLAUDE_CODE_SESSION_ID=44444444-4444-4444-4444-444444444444
$FLOW claim "$A12" >/dev/null
$FLOW relay "$A12" >/dev/null 2>&1 && bad "relay refused with no Handoff" || ok "relay refused with no Handoff"
fill "$A12" Handoff "Repro script half written at /tmp/x."
$FLOW relay "$A12" | grep -q "DRY open (relay): $A12" && ok "relay opens a new session on the same note" || bad "relay opens new session"
fill "$A12" Result "Reproduced with expired token."
out=$($FLOW finish "$A12")
echo "$out" | grep -q "DRY wake: $A1" && ok "last child wakes parent A1" || bad "last child wakes parent A1: $out"

export CLAUDE_CODE_SESSION_ID=22222222-2222-2222-2222-222222222222
fill "$A1" Result "Cause: refresh returns a null token."
out=$($FLOW finish "$A1")
echo "$out" | grep -q "DRY open (start): $A2" && ok "A1 finish opens sibling A2" || bad "A1 finish opens sibling A2: $out"

export CLAUDE_CODE_SESSION_ID=55555555-5555-5555-5555-555555555555
$FLOW claim "$A2" >/dev/null
fill "$A2" Result "Patched and tested."
$FLOW finish "$A2" | grep -q "DRY wake: $A" && ok "A2 finish wakes root" || bad "A2 finish wakes root"

export CLAUDE_CODE_SESSION_ID=11111111-1111-1111-1111-111111111111
has "$A" "### 1 Find cause" "root has A1 roll-up"
has "$A" "### 2 Patch and test" "root has A2 roll-up"
fill "$A" Result "Login bug fixed."
$FLOW finish "$A" | grep -q "JOB COMPLETE" && ok "root finish: job complete" || bad "root finish: job complete"
grep -A1 "## Done" "$T/proj/session-flow-note/INDEX.md" | grep -q "Fix login bug" && ok "index moves job to Done" || bad "index moves job to Done"

# Token hook.
TR="$T/chat.jsonl"
echo '{"type":"assistant","message":{"usage":{"input_tokens":5,"cache_read_input_tokens":200000,"cache_creation_input_tokens":60000}}}' > "$TR"
[ "$($FLOW tokens "$TR")" = 260005 ] && ok "tokens: reads context size" || bad "tokens: reads context size"
B=$(CLAUDE_CODE_SESSION_ID=66666666-6666-6666-6666-666666666666 $FLOW new "$T/proj" "Other job")
hook() { echo "{\"session_id\":\"$1\",\"transcript_path\":\"$TR\",\"cwd\":\"$T/proj\",\"stop_hook_active\":false}" | $FLOW hook-stop; }
hook 66666666-6666-6666-6666-666666666666 | grep -q '"decision": "block"' && ok "hook: blocks at limit" || bad "hook: blocks at limit"
[ -z "$(hook 66666666-6666-6666-6666-666666666666)" ] && ok "hook: only once per session" || bad "hook: only once per session"
B1=$($FLOW add "$B" "Child"); CLAUDE_CODE_SESSION_ID=77777777-7777-7777-7777-777777777777 $FLOW claim "$B1" >/dev/null
sed -i '' 's/^status: working/status: waiting/' "$B"
sed -i '' 's/^session: 666.*/session: 88888888-8888-8888-8888-888888888888/' "$B"
[ -z "$(hook 88888888-8888-8888-8888-888888888888)" ] && ok "hook: skips session with live branches" || bad "hook: skips session with live branches"
[ -z "$(FLOW_TOKENS=300000 hook 99999999-9999-9999-9999-999999999999)" ] && ok "hook: quiet under limit" || bad "hook: quiet under limit"

# Done notes never hand off; per-folder limits.
sed -i '' 's/^status: .*/status: done/' "$B1"
[ -z "$(hook 77777777-7777-7777-7777-777777777777)" ] && ok "hook: skips a finished session" || bad "hook: skips a finished session"
echo "{\"token_limit\": 250000, \"folder_limits\": {\"$T/proj\": 100}}" > "$CLAUDE_CONFIG_DIR/session-flow/config.json"
C=$(CLAUDE_CODE_SESSION_ID=12121212-1212-1212-1212-121212121212 $FLOW new "$T/proj" "Folder limit")
echo '{"type":"assistant","message":{"usage":{"input_tokens":500}}}' > "$TR"
hook 12121212-1212-1212-1212-121212121212 | grep -q block && ok "hook: folder limit applies inside folder" || bad "hook: folder limit applies inside folder"
echo "{\"session_id\":\"34343434-3434-3434-3434-343434343434\",\"transcript_path\":\"$TR\",\"cwd\":\"$T\"}" | $FLOW hook-stop | grep -q block && bad "hook: folder limit stays in its folder" || ok "hook: folder limit stays in its folder"

# Relay keeps handover history.
has "$A12" "^handovers: 44444444-4444-4444-4444-444444444444$" "relay records the old session in handovers"

# tree --json: verdicts, handover chain, counts; bad notes skipped.
sed -i '' 's/^handovers:.*/handovers: aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/' "$C"
D=$(CLAUDE_CODE_SESSION_ID=dddddddd-dddd-dddd-dddd-dddddddddddd $FLOW new "$T/proj" "Deleted job")
mkdir -p "$CLAUDE_CONFIG_DIR/session-flow/trash/2026-01-01/x" "$T/proj/session-flow-note/broken" "$T/p2/session-flow-note"
touch "$CLAUDE_CONFIG_DIR/session-flow/trash/2026-01-01/x/dddddddd-dddd-dddd-dddd-dddddddddddd.jsonl"
echo "no front matter" > "$T/proj/session-flow-note/broken/NOTE.md"
J="$T/tree.json"
$FLOW tree --json "$T/*/session-flow-note" > "$J" && ok "tree: runs" || bad "tree: runs"
tq() { python3 - "$J" "$1" <<'PY2'
import json, sys
d = json.load(open(sys.argv[1]))
jobs = {j["name"]: j for p in d["projects"] for j in p["jobs"]}
print(eval(sys.argv[2]))
PY2
}
[ "$(tq 'len(d["projects"])')" = 2 ] && ok "tree: one entry per root (glob)" || bad "tree: one entry per root (glob)"
[ "$(tq 'jobs["Fix login bug"]["verdict"], jobs["Fix login bug"]["done"], jobs["Fix login bug"]["total"]')" = "('finished', 5, 5)" ] && ok "tree: finished job with counts" || bad "tree: finished job with counts"
[ "$(tq 'jobs["Fix login bug"]["children"][0]["children"][1]["label"]')" = 1.2 ] && ok "tree: nested labels" || bad "tree: nested labels"
[ "$(tq 'jobs["Other job"]["verdict"], jobs["Other job"]["waitingOn"]')" = "('waiting', 0)" ] && ok "tree: waiting verdict" || bad "tree: waiting verdict"
[ "$(tq '[s["verdict"] for s in jobs["Folder limit"]["sessions"]]')" = "['handover', 'token-limit']" ] && ok "tree: handover chain then token-limit" || bad "tree: handover chain then token-limit: $(tq 'jobs["Folder limit"]["sessions"]')"
[ "$(tq 'jobs["Deleted job"]["verdict"]')" = deleted ] && ok "tree: deleted (chat in trash, not done)" || bad "tree: deleted"
[ "$(tq '"broken" in str(d)')" = False ] && ok "tree: bad note skipped" || bad "tree: bad note skipped"
E=$(CLAUDE_CODE_SESSION_ID=eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee $FLOW new "$T/p2" "Live job")
$FLOW tree --json "$T/p2/session-flow-note" > "$J"
[ "$(tq 'jobs["Live job"]["verdict"]')" = running ] && ok "tree: running verdict" || bad "tree: running verdict"
[ "$(tq 'd["projects"][0]["name"]')" = p2 ] && ok "tree: project name from folder" || bad "tree: project name from folder"

# tree --json --cwd: only the chat's own project, labelled Kind/name or Kind.
W="$T/work"; export FLOW_WORK_BASE="$W"
mkdir -p "$W/Personal/proj-a/src" "$W/Personal/proj-b" "$W/Company/acme"
$FLOW new "$W/Personal" "Personal job" >/dev/null
$FLOW new "$W/Personal/proj-a" "A job" >/dev/null
$FLOW new "$W/Personal/proj-b" "B job" >/dev/null
$FLOW new "$W/Company/acme" "Acme job" >/dev/null
cw() { $FLOW tree --json --cwd "$1" > "$J"; tq '[(p["name"], [j["name"] for j in p["jobs"]]) for p in d["projects"]]'; }
[ "$(cw "$W/Personal/proj-a/src")" = "[('Personal/proj-a', ['A job'])]" ] && ok "tree --cwd: Personal project only, from a subfolder" || bad "tree --cwd: Personal project: $(cw "$W/Personal/proj-a/src")"
[ "$(cw "$W/Personal")" = "[('Personal', ['Personal job'])]" ] && ok "tree --cwd: Personal folder itself only" || bad "tree --cwd: Personal folder: $(cw "$W/Personal")"
[ "$(cw "$W/Company/acme")" = "[('Company/acme', ['Acme job'])]" ] && ok "tree --cwd: Company project only" || bad "tree --cwd: Company project: $(cw "$W/Company/acme")"
[ "$(cw "$W/Company")" = "[]" ] && ok "tree --cwd: no notes gives an empty list" || bad "tree --cwd: empty: $(cw "$W/Company")"
[ "$(cw "$T/p2")" = "[('p2', ['Live job'])]" ] && ok "tree --cwd: elsewhere uses the folder name" || bad "tree --cwd: elsewhere: $(cw "$T/p2")"
unset FLOW_WORK_BASE

# .gitignore: notes are local, so a git project ignores session-flow-note/ by itself.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
[ -e "$T/proj/.gitignore" ] && bad "gitignore: none outside git" || ok "gitignore: none outside git"
G="$T/g"; mkdir -p "$G"; git -C "$G" init -q; printf 'node_modules' > "$G/.gitignore"
$FLOW new "$G" "Git job" >/dev/null
git -C "$G" check-ignore -q session-flow-note/x && ok "gitignore: notes ignored in git repo" || bad "gitignore: notes ignored in git repo"
has "$G/.gitignore" "^node_modules$" "gitignore: existing last line kept intact"
$FLOW new "$G" "Git job two" >/dev/null
[ "$(grep -c '^session-flow-note/$' "$G/.gitignore")" = 1 ] && ok "gitignore: line added once" || bad "gitignore: line added once"
[ -z "$(git -C "$G" status --porcelain --untracked-files=all | grep session-flow-note)" ] && ok "gitignore: git status shows no notes" || bad "gitignore: git status shows no notes"
H="$T/h"; mkdir -p "$H"; git -C "$H" init -q; echo "session-flow-note/" >> "$H/.git/info/exclude"
$FLOW new "$H" "Excluded job" >/dev/null
[ -e "$H/.gitignore" ] && bad "gitignore: skipped when already excluded" || ok "gitignore: skipped when already excluded"
mkdir -p "$G/sub"; $FLOW new "$G/sub" "Sub job" >/dev/null
git -C "$G" check-ignore -q sub/session-flow-note/x && ok "gitignore: subfolder project ignored" || bad "gitignore: subfolder project ignored"

echo; echo "$pass passed, $fail failed"; rm -rf "$T"; [ $fail -eq 0 ]
