#!/bin/bash
# Script tests for flow.py. Opens no chats (FLOW_DRY=1) and uses a throwaway config folder.
#   bash test_flow.sh
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
FLOW="python3 $HERE/flow.py"
T=$(mktemp -d)
export CLAUDE_CONFIG_DIR="$T/config" FLOW_DRY=1 CLAUDE_CODE_SESSION_ID=11111111-1111-1111-1111-111111111111
# The order tests run as in the desktop app (manual steps); openers are tested further down.
unset ITERM_SESSION_ID TMUX TMUX_PANE TERM_PROGRAM CLAUDE_CODE_ENTRYPOINT FLOW_MANUAL FLOW_TOKENS
mkdir -p "$T/proj" "$CLAUDE_CONFIG_DIR"
pass=0; fail=0
ok()   { pass=$((pass+1)); echo "ok   $1"; }
bad()  { fail=$((fail+1)); echo "FAIL $1"; }
has()  { grep -q -- "$2" "$1" && ok "$3" || bad "$3"; }
st()   { sed -n 's/^status: //p' "$1"; }
# Portable in-place edit (BSD and GNU sed differ): sub <file> <regex> <replacement>
sub()  { python3 - "$@" <<'PY'
import sys, re
p, a, b = sys.argv[1:]
s = open(p).read()
open(p, "w").write(re.sub(a, b, s, flags=re.M))
PY
}
fill() { python3 - "$1" "$2" "$3" <<'PY'
import sys, re
p, sec, text = sys.argv[1:]
s = open(p).read()
s = re.sub(rf"(^## {re.escape(sec)}\n)(.*?)(?=^## |\Z)", lambda m: m.group(1) + text + "\n\n", s, flags=re.S | re.M)
open(p, "w").write(s)
PY
}

A=$($FLOW new "$T/proj" "Fix login bug" --type fix --task "Find and fix the login bug.")
[ -f "$A" ] && ok "new: root note created" || bad "new: root note created"
[ "$(st "$A")" = working ] && ok "new: root is working" || bad "new: root is working"
has "$A" "session: $CLAUDE_CODE_SESSION_ID" "new: root claimed by this session"
has "$T/proj/.session-flow-note/INDEX.md" "Fix login bug" "index lists the job"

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
out=$($FLOW split "$A1" --rollup model)
echo "$out" | grep -q "DRY open (start): $A11" && ok "A1 split opens A11" || bad "A1 split opens A11"
echo "$out" | grep -q "a fresh roll-up chat" && has "$A1" "^rollup: model$" "split --rollup model is stored"
$FLOW split "$A1" --rollup maybe >/dev/null 2>&1 && bad "split refuses a bad --rollup" || ok "split refuses a bad --rollup"

# Two children can't run at once.
export CLAUDE_CODE_SESSION_ID=33333333-3333-3333-3333-333333333333
$FLOW claim "$A11" >/dev/null
$FLOW split "$A1" >/dev/null 2>&1 && bad "second split refused while A11 runs" || ok "second split refused while A11 runs"

$FLOW finish "$A11" >/dev/null 2>&1 && bad "finish refused with empty Result" || ok "finish refused with empty Result"
fill "$A11" Result "Logs show a null token."
fill "$A11" "Gist out" "Token is null after refresh."
out=$($FLOW finish "$A11")
echo "$out" | grep -q "DRY open (start): $A12" && ok "A11 finish opens A12" || bad "A11 finish opens A12: $out"
echo "$out" | grep -q "KEPT: " && ! echo "$out" | grep -q "DRY retire" && ok "A11 finish keeps its chat (no retire)" || bad "A11 finish keeps its chat: $out"
rt() { python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; flow.mode = lambda *a: '$1'; flow.retire('33333333-3333-3333-3333-333333333333', 'TAB', auto_exit=$2)"; }
rt terminal False | grep -q "Type /exit to close this chat" && ok "terminal finish asks the user to /exit" || bad "terminal finish asks the user to /exit"
rt manual False | grep -q "You can delete this chat now" && ok "desktop finish asks the user to delete" || bad "desktop finish asks the user to delete"
CLAUDE_CODE_ENTRYPOINT=cli rt manual False | grep -q "Type /exit to close this chat" && ok "CLI chat with no tab opener (print) asks to /exit" || bad "CLI chat with print opener asks to /exit"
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
echo "$out" | grep -q "DRY open (rollup): $A1" && ! echo "$out" | grep -q "DRY wake" && ok "last child: a fresh roll-up chat for A1 (rollup model), not a wake" || bad "rollup chat for A1: $out"
echo "$out" | grep -q "sonnet · low" && ok "roll-up chat: default model sonnet, effort low" || bad "roll-up chat model: $out"
[ "$(st "$A1")" = working ] && has "$A1" "^handovers: 22222222-2222-2222-2222-222222222222$" "roll-up chat: A1 working, its old chat in handovers"
CLAUDE_CODE_ENTRYPOINT=cli python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; print(flow.claude_cmd('/p', session_id='S', name='n', model='sonnet', effort='low'))" | grep -q -- "--model 'sonnet' --effort 'low'" && ok "claude_cmd passes --model and --effort" || bad "claude_cmd model flags"
export CLAUDE_CODE_SESSION_ID=21212121-2121-2121-2121-212121212121
out=$($FLOW claim "$A1")
echo "$out" | grep -q "## Children's results" && echo "$out" | grep -q "Reproduced with expired token." && echo "$out" | grep -q "## Task" && ok "claim prints Task and Children's results" || bad "claim output: $out"

$FLOW write "$A1" Result "Cause: refresh returns a null token." | grep -q "WROTE Result" && ok "write: Result" || bad "write: Result"
out=$($FLOW finish "$A1")
echo "$out" | grep -q "DRY open (start): $A2" && ok "A1 finish opens sibling A2" || bad "A1 finish opens sibling A2: $out"

export CLAUDE_CODE_SESSION_ID=55555555-5555-5555-5555-555555555555
$FLOW claim "$A2" >/dev/null
fill "$A2" Result "Patched and tested."
out=$($FLOW finish "$A2")
echo "$out" | grep -q "ROLLED UP .* by flow.py" && ! echo "$out" | grep -q "DRY wake\|DRY open" && ok "A2 finish: flow.py rolls the root up, no chat woken" || bad "A2 finish auto roll-up: $out"
echo "$out" | grep -q "JOB COMPLETE" && [ "$(st "$A")" = done ] && ok "root finish: job complete" || bad "root finish: job complete: $out"
has "$A" "### 1 Find cause" "root has A1 roll-up"
has "$A" "### 2 Patch and test" "root has A2 roll-up"
has "$A" "^- 1 Find cause: Cause: refresh returns a null token.$" "root Result: one line per subtask"
grep -A1 "## Done" "$T/proj/.session-flow-note/INDEX.md" | grep -q "Fix login bug" && ok "index moves job to Done" || bad "index moves job to Done"

# Token hook.
TR="$T/chat.jsonl"
echo '{"type":"assistant","message":{"usage":{"input_tokens":5,"cache_read_input_tokens":200000,"cache_creation_input_tokens":60000}}}' > "$TR"
[ "$($FLOW tokens "$TR")" = 260005 ] && ok "tokens: reads context size" || bad "tokens: reads context size"
B=$(CLAUDE_CODE_SESSION_ID=66666666-6666-6666-6666-666666666666 $FLOW new "$T/proj" "Other job" --type feature)
hook() { echo "{\"session_id\":\"$1\",\"transcript_path\":\"$TR\",\"cwd\":\"$T/proj\",\"stop_hook_active\":false}" | $FLOW hook-stop; }
hook 66666666-6666-6666-6666-666666666666 | grep -q '"decision": "block"' && ok "hook: blocks at limit" || bad "hook: blocks at limit"
[ -z "$(hook 66666666-6666-6666-6666-666666666666)" ] && ok "hook: only once per session" || bad "hook: only once per session"
B1=$($FLOW add "$B" "Child"); CLAUDE_CODE_SESSION_ID=77777777-7777-7777-7777-777777777777 $FLOW claim "$B1" >/dev/null
sub "$B" '^status: working' 'status: waiting'
sub "$B" '^session: 666.*' 'session: 88888888-8888-8888-8888-888888888888'
[ -z "$(hook 88888888-8888-8888-8888-888888888888)" ] && ok "hook: skips session with live branches" || bad "hook: skips session with live branches"
[ -z "$(FLOW_TOKENS=300000 hook 99999999-9999-9999-9999-999999999999)" ] && ok "hook: quiet under limit" || bad "hook: quiet under limit"

# Done notes never hand off; per-folder limits.
sub "$B1" '^status: .*' 'status: done'
[ -z "$(hook 77777777-7777-7777-7777-777777777777)" ] && ok "hook: skips a finished session" || bad "hook: skips a finished session"
echo "{\"token_limit\": 250, \"folder_limits\": {\"$T/proj\": 100}}" > "$CLAUDE_CONFIG_DIR/session-flow/config.json"
C=$(CLAUDE_CODE_SESSION_ID=12121212-1212-1212-1212-121212121212 $FLOW new "$T/proj" "Folder limit" --type feature)
echo '{"type":"assistant","message":{"usage":{"input_tokens":150000}}}' > "$TR"
hook 12121212-1212-1212-1212-121212121212 | grep -q block && ok "hook: folder limit applies inside folder" || bad "hook: folder limit applies inside folder"
echo "{\"session_id\":\"34343434-3434-3434-3434-343434343434\",\"transcript_path\":\"$TR\",\"cwd\":\"$T\"}" | $FLOW hook-stop | grep -q block && bad "hook: folder limit stays in its folder" || ok "hook: folder limit stays in its folder"

# Limits are typed in thousands (250 = 250K); 10000 or more is read as raw tokens (old configs).
lim() { python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; print(flow.limit())"; }
CFL="$CLAUDE_CONFIG_DIR/session-flow/config.json"; cp "$CFL" "$T/cfl.bak"
echo '{"token_limit": 250}' > "$CFL"; [ "$(lim)" = 250000 ] && ok "limit: config 250 means 250K" || bad "limit: config 250 -> $(lim)"
echo '{"token_limit": 250000}' > "$CFL"; [ "$(lim)" = 250000 ] && ok "limit: old raw 250000 still works" || bad "limit: raw 250000 -> $(lim)"
[ "$(FLOW_TOKENS=250 lim)" = 250000 ] && [ "$(FLOW_TOKENS=300000 lim)" = 300000 ] && ok "limit: FLOW_TOKENS in thousands, raw still works" || bad "limit: FLOW_TOKENS"
$FLOW config token_limit 300 >/dev/null && [ "$(lim)" = 300000 ] && ok "limit: flow config 300 means 300K" || bad "limit: flow config -> $(lim)"
$FLOW doctor 2>/dev/null | grep -q "token limit: 300K" && ok "doctor: shows the limit in K" || bad "doctor: limit in K"
cp "$T/cfl.bak" "$CFL"

# Relay keeps handover history.
has "$A12" "^handovers: 44444444-4444-4444-4444-444444444444$" "relay records the old session in handovers"
# An app osascript launches must not inherit this chat's markers (it would act as a child chat).
CLAUDE_CODE_CHILD_SESSION=1 CLAUDE_PID=1 CLAUDECODE=1 python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; e = flow.clean_env(); sys.exit(any(k in e for k in ('CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_PID', 'CLAUDECODE', 'CLAUDE_CODE_SESSION_ID')) or 'CLAUDE_CONFIG_DIR' not in e)" && ok "osascript env drops the chat's markers, keeps CLAUDE_CONFIG_DIR" || bad "osascript clean env"
# A second relay needs that session's own Handoff, not the stale one; handovers stay in order.
RL=$(CLAUDE_CODE_SESSION_ID=56565656-0000-0000-0000-000000000001 $FLOW new "$T/proj" "Relay twice" --type feature)
fill "$RL" Handoff "First handoff."
CLAUDE_CODE_SESSION_ID=56565656-0000-0000-0000-000000000001 $FLOW relay "$RL" >/dev/null 2>&1
CLAUDE_CODE_SESSION_ID=56565656-0000-0000-0000-000000000002 $FLOW claim "$RL" >/dev/null
CLAUDE_CODE_SESSION_ID=56565656-0000-0000-0000-000000000002 $FLOW relay "$RL" >/dev/null 2>&1 && bad "relay refused with a stale Handoff" || ok "relay refused with a stale Handoff"
printf 'Second handoff.\n' >> "$RL"
CLAUDE_CODE_SESSION_ID=56565656-0000-0000-0000-000000000002 $FLOW relay "$RL" >/dev/null 2>&1 && ok "relay allowed with a fresh Handoff" || bad "relay allowed with a fresh Handoff"
has "$RL" "^handovers: 56565656-0000-0000-0000-000000000001,56565656-0000-0000-0000-000000000002$" "two relays keep handovers in order"

# tree --json: verdicts, handover chain, counts; bad notes skipped.
sub "$C" '^handovers:.*' 'handovers: aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
D=$(CLAUDE_CODE_SESSION_ID=dddddddd-dddd-dddd-dddd-dddddddddddd $FLOW new "$T/proj" "Deleted job" --type feature)
mkdir -p "$CLAUDE_CONFIG_DIR/session-flow/trash/2026-01-01/x" "$T/proj/.session-flow-note/broken" "$T/p2/.session-flow-note"
touch "$CLAUDE_CONFIG_DIR/session-flow/trash/2026-01-01/x/dddddddd-dddd-dddd-dddd-dddddddddddd.jsonl"
echo "no front matter" > "$T/proj/.session-flow-note/broken/NOTE.md"
J="$T/tree.json"
$FLOW tree --json "$T/*/.session-flow-note" > "$J" && ok "tree: runs" || bad "tree: runs"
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
[ "$(tq 'jobs["Fix login bug"]["type"], jobs["Fix login bug"]["children"][0]["type"], jobs["Other job"]["type"]')" = "('fix', 'fix', 'feature')" ] && ok "tree: type, children take the root's" || bad "tree: type: $(tq 'jobs["Fix login bug"]["type"], jobs["Fix login bug"]["children"][0]["type"]')"
[ "$(tq 'len(jobs["Other job"]["started"]), jobs["Other job"]["started"][4]')" = "(10, '-')" ] && ok "tree: started date (YYYY-MM-DD)" || bad "tree: started: $(tq 'jobs["Other job"]["started"]')"
[ "$(tq '"broken" in str(d)')" = False ] && ok "tree: bad note skipped" || bad "tree: bad note skipped"
# hide / unhide: the pane's Remove section changes only the pane; the notes stay.
[ "$(tq 'jobs["Other job"]["hidden"]')" = False ] && ok "tree: jobs shown by default" || bad "tree: hidden default"
$FLOW hide "$B" | grep -q "^HIDDEN: " && ok "hide: prints HIDDEN" || bad "hide: prints HIDDEN"
$FLOW hide "$B" >/dev/null
$FLOW tree --json "$T/*/.session-flow-note" > "$J"
[ "$(tq 'jobs["Other job"]["hidden"], jobs["Fix login bug"]["hidden"]')" = "(True, False)" ] && ok "hide: only that job is hidden" || bad "hide: $(tq 'jobs["Other job"]["hidden"]')"
[ -f "$B" ] && [ "$(python3 -c "import json;print(json.load(open('$T/proj/.session-flow-note/.hidden')))")" = "['$(basename "$(dirname "$B")")']" ] && ok "hide: note kept, listed once in .hidden" || bad "hide: .hidden file"
$FLOW hide "$(dirname "$A")/1-$(ls "$(dirname "$A")" | grep '^1-' | head -1 | cut -d- -f2-)/NOTE.md" >/dev/null 2>&1 && bad "hide: a subtask is refused" || ok "hide: a subtask is refused"
$FLOW unhide "$B" | grep -q "^SHOWN: " && ok "unhide: prints SHOWN" || bad "unhide: prints SHOWN"
$FLOW tree --json "$T/*/.session-flow-note" > "$J"
[ "$(tq 'jobs["Other job"]["hidden"]')" = False ] && ok "unhide: shown again" || bad "unhide: shown again"
E=$(CLAUDE_CODE_SESSION_ID=eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee $FLOW new "$T/p2" "Live job" --type feature)
$FLOW tree --json "$T/p2/.session-flow-note" > "$J"
[ "$(tq 'jobs["Live job"]["verdict"]')" = running ] && ok "tree: running verdict" || bad "tree: running verdict"
[ "$(tq 'd["projects"][0]["name"]')" = p2 ] && ok "tree: project name from folder" || bad "tree: project name from folder"

# tree --json --cwd: only the chat's own project, labelled Kind/name or Kind (config project_folders).
W="$T/work"
mkdir -p "$W"
$FLOW config project_folders "[\"$W/Personal\", \"$W/Company\"]" >/dev/null
mkdir -p "$W/Personal/proj-a/src" "$W/Personal/proj-b" "$W/Company/acme"
$FLOW new "$W/Personal" "Personal job" --type feature >/dev/null
$FLOW new "$W/Personal/proj-a" "A job" --type feature >/dev/null
$FLOW new "$W/Personal/proj-b" "B job" --type feature >/dev/null
$FLOW new "$W/Company/acme" "Acme job" --type feature >/dev/null
cw() { $FLOW tree --json --cwd "$1" > "$J"; tq '[(p["name"], [j["name"] for j in p["jobs"]]) for p in d["projects"]]'; }
[ "$(cw "$W/Personal/proj-a/src")" = "[('Personal/proj-a', ['A job'])]" ] && ok "tree --cwd: Personal project only, from a subfolder" || bad "tree --cwd: Personal project: $(cw "$W/Personal/proj-a/src")"
[ "$(cw "$W/Personal")" = "[('Personal', ['Personal job'])]" ] && ok "tree --cwd: Personal folder itself only" || bad "tree --cwd: Personal folder: $(cw "$W/Personal")"
[ "$(cw "$W/Company/acme")" = "[('Company/acme', ['Acme job'])]" ] && ok "tree --cwd: Company project only" || bad "tree --cwd: Company project: $(cw "$W/Company/acme")"
[ "$(cw "$W/Company")" = "[]" ] && ok "tree --cwd: no notes gives an empty list" || bad "tree --cwd: empty: $(cw "$W/Company")"
[ "$(cw "$T/p2")" = "[('p2', ['Live job'])]" ] && ok "tree --cwd: elsewhere uses the folder name" || bad "tree --cwd: elsewhere: $(cw "$T/p2")"
$FLOW config project_folders --unset >/dev/null
[ "$(cw "$W/Personal/proj-a/src")" = "[]" ] && ok "tree --cwd: without project_folders, uses the folder (no git)" || bad "tree --cwd: no project_folders: $(cw "$W/Personal/proj-a/src")"

# .gitignore: notes are local, so a git project ignores .session-flow-note/ by itself.
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
[ -e "$T/proj/.gitignore" ] && bad "gitignore: none outside git" || ok "gitignore: none outside git"
G="$T/g"; mkdir -p "$G"; git -C "$G" init -q; printf 'node_modules' > "$G/.gitignore"
$FLOW new "$G" "Git job" --type feature >/dev/null
git -C "$G" check-ignore -q .session-flow-note/x && ok "gitignore: notes ignored in git repo" || bad "gitignore: notes ignored in git repo"
has "$G/.gitignore" "^node_modules$" "gitignore: existing last line kept intact"
$FLOW new "$G" "Git job two" --type feature >/dev/null
[ "$(grep -c '^\.session-flow-note/$' "$G/.gitignore")" = 1 ] && ok "gitignore: line added once" || bad "gitignore: line added once"
[ -z "$(git -C "$G" status --porcelain --untracked-files=all | grep .session-flow-note)" ] && ok "gitignore: git status shows no notes" || bad "gitignore: git status shows no notes"
H="$T/h"; mkdir -p "$H"; git -C "$H" init -q; echo ".session-flow-note/" >> "$H/.git/info/exclude"
$FLOW new "$H" "Excluded job" --type feature >/dev/null
[ -e "$H/.gitignore" ] && bad "gitignore: skipped when already excluded" || ok "gitignore: skipped when already excluded"
mkdir -p "$G/sub"; $FLOW new "$G/sub" "Sub job" --type feature >/dev/null
git -C "$G" check-ignore -q sub/.session-flow-note/x && ok "gitignore: subfolder project ignored" || bad "gitignore: subfolder project ignored"

# ---------- settings ----------
CF="$CLAUDE_CONFIG_DIR/session-flow/config.json"
mv "$CF" "$T/cf.bak"
[ "$($FLOW config token_limit)" = 150 ] && ok "config: default token_limit" || bad "config: default token_limit"
[ "$($FLOW config opener)" = '"auto"' ] && ok "config: default opener auto" || bad "config: default opener"
[ "$($FLOW config separation.enabled)" = false ] && ok "config: separation off by default" || bad "config: separation default"
[ "$($FLOW config auto_retire)" = false ] && [ "$($FLOW config trash_days)" = 7 ] && ok "config: auto_retire (unused) false and trash_days defaults" || bad "config: retire defaults"
[ "$($FLOW config note_root)" = '"git"' ] && ok "config: note_root git by default" || bad "config: note_root default"
$FLOW config | grep -q "(default)" && ok "config: lists defaults" || bad "config: lists defaults"
[ ! -e "$CF" ] && ok "config: reading writes nothing" || bad "config: reading writes nothing"
$FLOW config opener tmux >/dev/null && [ "$($FLOW config opener)" = '"tmux"' ] && ok "config: set opener" || bad "config: set opener"
$FLOW config opener bogus >/dev/null 2>&1 && bad "config: bad opener refused" || ok "config: bad opener refused"
$FLOW config trash_days -3 >/dev/null 2>&1 && bad "config: bad number refused" || ok "config: bad number refused"
$FLOW config nosuchkey 1 >/dev/null 2>&1 && bad "config: unknown key refused" || ok "config: unknown key refused"
$FLOW config separation.enabled true >/dev/null && [ "$($FLOW config separation)" = '{"enabled": true, "protected": []}' ] && ok "config: set a nested key" || bad "config: nested key: $($FLOW config separation)"
$FLOW config separation --unset >/dev/null; $FLOW config opener --unset >/dev/null
[ "$($FLOW config opener)" = '"auto"' ] && ok "config: unset goes back to default" || bad "config: unset"
echo '{"token_limit": "lots", "opener": "print"}' > "$CF"
[ "$($FLOW config token_limit)" = 150 ] && [ "$($FLOW config opener)" = '"print"' ] && ok "config: a bad value falls back, good ones kept" || bad "config: bad value fallback"
echo '{not json' > "$CF"
[ "$($FLOW config token_limit 2>/dev/null)" = 150 ] && ok "config: broken file falls back to defaults" || bad "config: broken file"
echo '{"session_id":"56565656-5656-5656-5656-565656565656","transcript_path":"/nope","cwd":"/nope"}' | $FLOW hook-stop; [ $? = 0 ] && ok "hook: never fails on a broken config or bad input" || bad "hook: failed"
echo '{}' > "$CF"

# ---------- openers and separation (FLOW_DRY prints the commands) ----------
P="$T/op"; mkdir -p "$P"
O=$(CLAUDE_CODE_SESSION_ID=13131313-1313-1313-1313-131313131313 $FLOW new "$P" "Opener job" --type feature)
O1=$($FLOW add "$O" "One"); O2=$($FLOW add "$O" "Two")
spl() { sub "$O" '^status: .*' 'status: working'; CLAUDE_CODE_ENTRYPOINT=cli "$@" $FLOW split "$O" 2>&1; }
for o in iterm terminal tmux; do
  $FLOW config opener $o >/dev/null
  out=$(spl env)
  case $o in
    iterm)    echo "$out" | grep -q "DRY run: osascript iterm-new" && ok "opener iterm: opens an iTerm2 tab" || bad "opener iterm: $out";;
    terminal) echo "$out" | grep -q "DRY run: osascript terminal-new" && ok "opener terminal: opens a Terminal.app window" || bad "opener terminal: $out";;
    tmux)     echo "$out" | grep -q "DRY run: tmux new-window" && echo "$out" | grep -q "send-keys" && ok "opener tmux: new window and types the command" || bad "opener tmux: $out";;
  esac
  echo "$out" | grep -q "claude --session-id" && ok "opener $o: runs claude with a fresh session id" || bad "opener $o: no claude command"
done
$FLOW config opener print >/dev/null
out=$(spl env); echo "$out" | grep -q "MANUAL STEP" && echo "$out" | grep -q "cd '$P' && claude" && ok "opener print: a manual step with the command to run" || bad "opener print: $out"
$FLOW config opener auto >/dev/null
out=$(spl env TMUX=/tmp/x TMUX_PANE=%9); echo "$out" | grep -q "DRY run: tmux new-window" && ok "opener auto: tmux when running in tmux" || bad "opener auto tmux: $out"
if [ "$(uname)" = Darwin ]; then
  out=$(spl env TERM_PROGRAM=Apple_Terminal); echo "$out" | grep -q "terminal-new" && ok "opener auto: Terminal.app when running in it" || bad "opener auto terminal: $out"
  out=$(spl env ITERM_SESSION_ID=w0t0p0:ABC); echo "$out" | grep -q "iterm-new" && ok "opener auto: iTerm2 when running in it" || bad "opener auto iterm: $out"
else
  out=$(spl env); echo "$out" | grep -q "MANUAL STEP" && ok "opener auto: print elsewhere (no tmux)" || bad "opener auto print: $out"
fi
$FLOW config opener terminal >/dev/null
out=$(spl env FLOW_MANUAL=1); echo "$out" | grep -q "MANUAL STEP" && ! echo "$out" | grep -q "DRY run" && ok "desktop (FLOW_MANUAL): manual step, no tab" || bad "FLOW_MANUAL: $out"
out=$(sub "$O" '^status: .*' 'status: working'; $FLOW split "$O" 2>&1); echo "$out" | grep -q "MANUAL STEP" && ok "not the CLI (desktop app): manual step" || bad "non-cli: $out"
$FLOW config separation "{\"enabled\": true, \"protected\": [\"$P\"]}" >/dev/null
out=$(spl env); echo "$out" | grep -q "MANUAL STEP" && ! echo "$out" | grep -q "DRY run" && ok "separation on: protected folder gets a manual step only" || bad "separation on: $out"
$FLOW config separation.enabled false >/dev/null
out=$(spl env); echo "$out" | grep -q "DRY run: osascript terminal-new" && ok "separation off: the same folder gets a tab" || bad "separation off: $out"
$FLOW config separation "{\"enabled\": true, \"protected\": [\"$T/elsewhere\"]}" >/dev/null
out=$(spl env); echo "$out" | grep -q "terminal-new" && ok "separation on: other folders still get tabs" || bad "separation other: $out"
$FLOW config separation --unset >/dev/null
# Waking types into the parent's own tab, whatever opener is set.
sub "$O" '^iterm:.*' 'iterm: tmux:%7'
sub "$O" '^status: .*' 'status: waiting'
out=$(python3 -c "import sys, os; os.environ['CLAUDE_CODE_ENTRYPOINT']='cli'; sys.path.insert(0, '$HERE'); import flow; flow.wake(flow.Note('$O'))" 2>&1)
echo "$out" | grep -q "DRY run: tmux send-keys -t %7 -l 'Run the session-flow skill" && ok "wake: types into the parent's tmux pane" || bad "wake tmux: $out"
sub "$O" '^iterm:.*' 'iterm: terminal:/dev/ttys009'
CLAUDE_CODE_ENTRYPOINT=cli python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; flow.IS_MAC = True; flow.wake(flow.Note('$O'))" | grep -q "osascript terminal-write /dev/ttys009" && ok "wake: types into the parent's Terminal.app tab" || bad "wake terminal"
sub "$O" '^iterm:.*' 'iterm: ABC-DEF'
python3 -c "import sys, os; os.environ['CLAUDE_CODE_ENTRYPOINT']='cli'; sys.path.insert(0, '$HERE'); import flow; flow.IS_MAC = True; flow.wake(flow.Note('$O'))" | grep -q "osascript iterm-write ABC-DEF" && ok "wake: a bare tab id is iTerm2 (older notes)" || bad "wake iterm"
# The tab a chat runs in.
tab() { env "$@" python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; print(flow.current_tab())"; }
[ "$(tab TMUX_PANE=%3)" = "tmux:%3" ] && ok "tab: tmux pane" || bad "tab: tmux pane"
[ "$(tab ITERM_SESSION_ID=w0t1p0:XYZ)" = "XYZ" ] && ok "tab: iTerm2 session" || bad "tab: iTerm2"
[ -z "$(tab)" ] && ok "tab: unknown elsewhere" || bad "tab: unknown"
# Launcher: only when config names one; exit 3 means manual.
L="$T/launch.sh"; printf '#!/bin/sh\nexit 3\n' > "$L"; chmod +x "$L"
$FLOW config opener auto >/dev/null; $FLOW config launcher "$L" >/dev/null
sub "$O" '^status: .*' 'status: working'; sub "$O2" '^status: .*' 'status: pending'
out=$(spl env); echo "$out" | grep -q "DRY run: $L open" && ok "launcher: used when config names it" || bad "launcher: $out"
$FLOW config launcher --unset >/dev/null; $FLOW config opener --unset >/dev/null
# goto: focus or resume.
G1=$(sub "$O2" '^session:.*' 'session: 15151515-1515-1515-1515-151515151515'; sub "$O2" '^iterm:.*' 'iterm: tmux:%4'; echo ok)
out=$(CLAUDE_CODE_ENTRYPOINT=cli $FLOW goto "$O2" 2>&1)
echo "$out" | grep -q "claude --resume 15151515" && ok "goto: resumes a closed chat" || bad "goto: $out"
out=$(FLOW_MANUAL=1 $FLOW goto "$O2" 2>&1); echo "$out" | grep -q "MANUAL STEP.*claude --resume 15151515" && ok "goto: manual elsewhere" || bad "goto manual: $out"
# Finished chats are kept: finish never queues a chat for the trash, even with an old auto_retire: true.
$FLOW config auto_retire true >/dev/null
mkdir -p "$T/keep"; KP=$(CLAUDE_CODE_SESSION_ID=16161616-1616-1616-1616-161616161616 $FLOW new "$T/keep" "Keep job" --type feature)
fill "$KP" Result "kept"
out=$(CLAUDE_CODE_SESSION_ID=16161616-1616-1616-1616-161616161616 CLAUDE_CODE_ENTRYPOINT=cli FLOW_DRY=0 FLOW_MANUAL=1 $FLOW finish "$KP" 2>&1)
echo "$out" | grep -q "KEPT: .*never moved to the trash" && echo "$out" | grep -q "Type /exit" && ok "finish: the chat is kept (terminal wording)" || bad "finish keep: $out"
{ [ ! -s "$CLAUDE_CONFIG_DIR/session-flow/retire.tsv" ] || ! grep -q 16161616 "$CLAUDE_CONFIG_DIR/session-flow/retire.tsv"; } && ok "finish: nothing queued for the trash" || bad "finish queued a chat for the trash"
[ ! -e "$CLAUDE_CONFIG_DIR/session-flow/pending/16161616-1616-1616-1616-161616161616.json" ] || ! grep -q '"delete"' "$CLAUDE_CONFIG_DIR/session-flow/pending/16161616-1616-1616-1616-161616161616.json" && ok "finish: no delete step on the band" || bad "finish offered a delete step"
$FLOW config auto_retire --unset >/dev/null

# ---------- note_root ----------
NR="$T/allnotes"; mkdir -p "$NR" "$T/nr"
$FLOW config note_root "$NR" >/dev/null
X=$(CLAUDE_CODE_SESSION_ID=17171717-1717-1717-1717-171717171717 $FLOW new "$T/nr" "Fixed root job" --type feature)
case "$X" in */allnotes/.session-flow-note/fixed-root-job/NOTE.md) ok "note_root: a fixed folder holds the notes";; *) bad "note_root fixed: $X";; esac
has "$X" "^folder: $T/nr$" "note_root: the note keeps the work folder"
echo '{"type":"assistant","message":{"usage":{"input_tokens":999999}}}' > "$TR"
echo "{\"session_id\":\"17171717-1717-1717-1717-171717171717\",\"transcript_path\":\"$TR\",\"cwd\":\"$T/nr\"}" | $FLOW hook-stop | grep -q "relay" && ok "note_root: hook finds the note there" || bad "note_root: hook"
$FLOW config note_root --unset >/dev/null

# ---------- lock ----------
K="$T/lk"; mkdir -p "$K"
KN=$(CLAUDE_CODE_SESSION_ID=18181818-1818-1818-1818-181818181818 $FLOW new "$K" "Lock job" --type feature)
for i in 1 2 3 4 5 6; do $FLOW add "$KN" "Part $i" > "$T/add$i.out" 2>&1 & done; wait
[ "$(ls -d "$(dirname "$KN")"/[0-9]-* | wc -l | tr -d ' ')" = 6 ] && ok "lock: 6 parallel adds make 6 subtasks" || bad "lock: parallel adds: $(cat "$T"/add*.out)"
[ "$(ls -d "$(dirname "$KN")"/[0-9]-* | sed 's#.*/\([0-9]*\)-.*#\1#' | sort -n | tr '\n' ' ')" = "1 2 3 4 5 6 " ] && ok "lock: numbers unique and in order" || bad "lock: numbers"
python3 -c "
import sys, time; sys.path.insert(0, '$HERE'); import flow
with flow.notes_lock('$KN'):
    open('$T/held', 'w').close(); time.sleep(2)" &
while [ ! -e "$T/held" ]; do :; done
FLOW_LOCK_TIMEOUT=0.3 $FLOW add "$KN" "Too soon" >/dev/null 2>&1 && bad "lock: a held lock times out" || ok "lock: a held lock times out"
s0=$(date +%s); $FLOW add "$KN" "After wait" >/dev/null && s1=$(date +%s)
[ $((s1 - s0)) -ge 1 ] && ok "lock: a command waits for the lock, then runs" || bad "lock: did not wait"
wait
python3 -c "
import sys; sys.path.insert(0, '$HERE'); import flow
flow.fcntl = None
with flow.file_lock('$T/x.lock'):
    with flow.file_lock('$T/x.lock'): pass
import os; print(os.path.exists('$T/x.lock.d'))" | grep -q False && ok "lock: fallback lock (no fcntl) is re-entrant and cleaned up" || bad "lock: fallback"
mkdir -p "$CLAUDE_CONFIG_DIR/session-flow/pending"
CLAUDE_CODE_SESSION_ID=19191919-1919-1919-1919-191919191919 python3 -c "
import sys; sys.path.insert(0, '$HERE'); import flow, threading
flow.DRY = False
ts = [threading.Thread(target=flow.offer, args=({'kind': 'start', 'title': str(i)},)) for i in range(8)]
[t.start() for t in ts]; [t.join() for t in ts]"
[ "$(python3 -c "import json; print(len(json.load(open('$CLAUDE_CONFIG_DIR/session-flow/pending/19191919-1919-1919-1919-191919191919.json'))['steps']))")" = 8 ] && ok "offer: steps saved under the lock" || bad "offer: lost steps"

# ---------- doctor in a sandbox HOME ----------
SB="$T/sandbox"; mkdir -p "$SB/home" "$SB/repo"; git -C "$SB/repo" init -q
dr() { (cd "$SB/repo" && env -i PATH="$PATH" HOME="$SB/home" "$@" python3 "$HERE/flow.py" doctor 2>&1); }
out=$(dr); [ $? = 0 ] && ok "doctor: runs clean in a fresh HOME" || bad "doctor fresh: $out"
echo "$out" | grep -q "no Stop hook" && ok "doctor: says the Stop hook is missing, with a fix" || bad "doctor: hook warning"
echo "$out" | grep -q "settings: defaults" && ok "doctor: defaults with no config.json" || bad "doctor: defaults"
mkdir -p "$SB/home/.claude"
printf '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"python3 %s hook-stop"}]}]}}' "$HERE/flow.py" > "$SB/home/.claude/settings.json"
out=$(dr); echo "$out" | grep -q "ok    Stop hook" && echo "$out" | grep -q "0 problem(s), 0 warning(s)" && ok "doctor: fully clean with the hook installed" || bad "doctor hook: $out"
mkdir -p "$SB/home/.claude/session-flow"; echo '{bad' > "$SB/home/.claude/session-flow/config.json"
out=$(dr); [ $? = 1 ] && echo "$out" | grep -q "FAIL  config.json" && ok "doctor: a broken config.json is a problem" || bad "doctor broken: $out"
echo '{"opener": "tmux"}' > "$SB/home/.claude/session-flow/config.json"
out=$(dr PATH=/usr/bin:/bin); echo "$out" | grep -q "opener: tmux" && ok "doctor: checks the opener" || bad "doctor opener: $out"
rm -rf "$SB/home/.claude/session-flow"; mkdir -p "$SB/repo/.session-flow-note"
out=$(dr); echo "$out" | grep -q "not gitignored" && ok "doctor: notes not gitignored is flagged" || bad "doctor gitignore: $out"
echo '.session-flow-note/' > "$SB/repo/.gitignore"
out=$(dr); echo "$out" | grep -q "notes are gitignored" && ok "doctor: gitignored notes ok" || bad "doctor gitignored: $out"
mkdir -p "$SB/home/.claude/plugins"
printf '{"version":2,"plugins":{"helper-desk@benai-mods":[{}],"screen-share@benai-mods":[{}],"vercel@other":[{}]}}' > "$SB/home/.claude/plugins/installed_plugins.json"
out=$(dr); echo "$out" | grep -q "warn  benAI mods still installed.*helper-desk (progress bar" && echo "$out" | grep -q "claude plugin uninstall helper-desk@benai-mods" && ! echo "$out" | grep -q "screen-share (" && ok "doctor: warns about a benAI mod session-flow covers, with the uninstall fix" || bad "doctor benai: $out"
printf '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"python3 %s hook-stop"}]}]},"enabledPlugins":{"helper-desk@benai-mods":false}}' "$HERE/flow.py" > "$SB/home/.claude/settings.json"
out=$(dr); ! echo "$out" | grep -q "benAI mods still installed" && echo "$out" | grep -q "ok    benAI mods: only screen-share" && ok "doctor: a turned-off benAI mod and screen-share are no warning" || bad "doctor benai off: $out"
rm -rf "$SB/home/.claude/plugins"
out=$(CLAUDE_CONFIG_DIR="$SB/alt" dr CLAUDE_CONFIG_DIR="$SB/alt"); echo "$out" | grep -q "$SB/alt/session-flow" && ok "doctor: honours CLAUDE_CONFIG_DIR" || bad "doctor CLAUDE_CONFIG_DIR: $out"

# open-step: the band's Start / Wake buttons in a terminal go through flow.py.
OS_ID=20202020-2020-2020-2020-202020202020
mkdir -p "$T/os"
OR=$(CLAUDE_CODE_SESSION_ID=$OS_ID $FLOW new "$T/os" "Open step job" --type feature)
OC=$($FLOW add "$OR" "Child one")
mkdir -p "$CLAUDE_CONFIG_DIR/session-flow/pending"
PF="$CLAUDE_CONFIG_DIR/session-flow/pending/$OS_ID.json"
printf '{"steps":[{"kind":"start","title":"Child one","folder":"%s","prompt":"Run the session-flow skill. Your note: %s","note":"%s","id":"start-1"},{"kind":"wake","title":"root","folder":"%s","prompt":"wake","note":"%s","session":"%s","id":"wake-2"},{"kind":"delete","title":"x","id":"delete-3"}]}' "$T/os" "$OC" "$OC" "$T/os" "$OR" "$OS_ID" > "$PF"
out=$(FLOW_MANUAL=1 $FLOW open-step start-1 --session $OS_ID 2>&1); rc=$?
[ $rc = 3 ] && echo "$out" | grep -q "MANUAL STEP" && echo "$out" | grep -q "cd .* && claude --name 'feat\[A1.1\]: Child one' --model 'opus' --effort 'medium' 'Run the session-flow skill" && ok "open-step: manual mode exits 3 with the command (chat named, model passed)" || bad "open-step manual ($rc): $out"
out=$(FLOW_DRY=0 FLOW_MANUAL=1 $FLOW open-step start-1 --session $OS_ID 2>&1)
[ "$(python3 -c "import json; print(len(json.load(open('$PF'))['steps']))")" = 3 ] && ok "open-step: a manual step is not saved twice" || bad "open-step saved a duplicate step"
out=$(CLAUDE_CODE_ENTRYPOINT= $FLOW config opener tmux >/dev/null; TMUX=1 $FLOW open-step start-1 --session $OS_ID 2>&1); rc=$?
[ $rc = 0 ] && echo "$out" | grep -q "DRY open (start): $OC" && ok "open-step: start opens the subtask with the opener (no CLI entrypoint needed)" || bad "open-step start ($rc): $out"
$FLOW config opener --unset >/dev/null
out=$($FLOW open-step wake-2 --session $OS_ID 2>&1)
echo "$out" | grep -q "ALREADY" && ok "open-step: a parent that is not waiting is not woken" || bad "open-step wake: $out"
$FLOW open-step delete-3 --session $OS_ID >/dev/null 2>&1; [ $? = 1 ] && ok "open-step: a delete step can't be opened" || bad "open-step delete"
$FLOW open-step nope --session $OS_ID >/dev/null 2>&1; [ $? = 1 ] && ok "open-step: unknown id refused" || bad "open-step unknown id"
sub "$OC" '^status: .*' 'status: working'
out=$(TMUX=1 FLOW_DRY=0 $FLOW open-step start-1 --session $OS_ID 2>&1)
echo "$out" | grep -q "ALREADY" && grep -q '"status": "already started (working)"' "$PF" && ok "open-step: a started subtask is not opened twice, and the step is marked done" || bad "open-step twice: $out"

# apply-userconfig: the plugin's install answers -> config.json, keeping hand edits.
UC="$T/uc"; mkdir -p "$UC"
au() { CLAUDE_CONFIG_DIR="$UC" $FLOW apply-userconfig "$1" 2>&1; }
cf() { CLAUDE_CONFIG_DIR="$UC" $FLOW config "$1"; }
DEF='{"separation":false,"protected_folders":"","opener":"auto","trash_days":7,"token_limit":150}'
out=$(au "$DEF"); [ -z "$out" ] && [ ! -f "$UC/session-flow/config.json" ] && ok "apply-userconfig: first run with defaults writes nothing" || bad "apply-userconfig defaults: $out"
CLAUDE_CONFIG_DIR="$UC" $FLOW config separation '{"enabled": true, "protected": ["~/co"]}' >/dev/null
out=$(au "$DEF"); [ "$(cf separation.enabled)" = true ] && ok "apply-userconfig: unchanged answers keep hand edits" || bad "apply-userconfig undid a hand edit: $out"
out=$(au '{"separation":false,"protected_folders":"~/a, ~/b ;~/c","opener":"tmux","auto_retire":false,"trash_days":3,"token_limit":400}')
[ "$(cf opener)" = '"tmux"' ] && [ "$(cf trash_days)" = 3 ] && [ "$(cf token_limit)" = 400 ] && [ "$(cf auto_retire)" = false ] && [ "$(cf separation.enabled)" = true ] && ok "apply-userconfig: changed answers are written, an unchanged one keeps the hand edit" || bad "apply-userconfig change: $out"
[ "$(cf separation.protected)" = '["~/a", "~/b", "~/c"]' ] && ok "apply-userconfig: protected folders split on , and ;" || bad "apply-userconfig protected: $(cf separation.protected)"
out=$(au '{"opener":"bogus","trash_days":-1}'); [ "$(cf opener)" = '"tmux"' ] && echo "$out" | grep -q "skipped" && ok "apply-userconfig: bad answers are skipped" || bad "apply-userconfig bad: $out"
UK="$T/uk"; mkdir -p "$UK"
CLAUDE_CONFIG_DIR="$UK" $FLOW apply-userconfig '{"token_limit":300}' >/dev/null
[ "$(CLAUDE_CONFIG_DIR="$UK" python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; print(flow.limit())")" = 300000 ] && ok "apply-userconfig: token_limit 300 means 300K" || bad "apply-userconfig: token_limit thousands"
au 'nope' >/dev/null; [ $? = 2 ] && ok "apply-userconfig: non-JSON refused" || bad "apply-userconfig non-JSON"

# ---------- start (the job tree pane's Start chat) and goto --desktop ----------
S="$T/st"; mkdir -p "$S"
SR=$(CLAUDE_CODE_SESSION_ID=19191919-1919-1919-1919-191919191919 $FLOW new "$S" "Start job" --type feature)
S1=$($FLOW add "$SR" "One"); S2=$($FLOW add "$SR" "Two")
startable() { $FLOW tree --json --cwd "$S" | python3 -c "import json,sys; d=json.load(sys.stdin); print([k['startable'] for k in d['projects'][0]['jobs'][0]['children']])"; }
[ "$(startable)" = "[False, False]" ] && ok "start: nothing startable before the parent splits" || bad "start: before split $(startable)"
$FLOW start "$S1" >/dev/null 2>&1; [ $? = 1 ] && ok "start: refused while the parent is not waiting" || bad "start: parent not waiting"
sub "$SR" '^status: .*' 'status: waiting'
[ "$(startable)" = "[True, False]" ] && ok "start: only the next subtask is startable" || bad "start: next only $(startable)"
$FLOW start "$S2" >/dev/null 2>&1; [ $? = 1 ] && ok "start: a later subtask is refused" || bad "start: later subtask"
out=$($FLOW start "$S1" --desktop 2>&1); code=$?
[ $code = 3 ] && echo "$out" | grep -q '^STEP {.*"folder": "'"$S"'".*Your note: '"$S1"'' && ok "start --desktop: STEP with folder and first message, exit 3" || bad "start desktop ($code): $out"
out=$(FLOW_MANUAL=1 $FLOW start "$S1" --terminal 2>&1); [ $? = 3 ] && echo "$out" | grep -q "MANUAL STEP" && ok "start: manual where no tab can open" || bad "start manual: $out"
out=$($FLOW config opener tmux >/dev/null; $FLOW start "$S1" --terminal 2>&1); code=$?; $FLOW config opener --unset >/dev/null
[ $code = 0 ] && echo "$out" | grep -q "DRY open (start): $S1" && ok "start --terminal: opens a tab with the opener" || bad "start terminal ($code): $out"
sub "$S1" '^status: .*' 'status: working'
[ "$(startable)" = "[False, False]" ] && ok "start: nothing startable while a subtask runs" || bad "start: running $(startable)"
$FLOW start "$S2" >/dev/null 2>&1; [ $? = 1 ] && ok "start: refused while a sibling runs" || bad "start: sibling running"
sub "$S1" '^status: .*' 'status: pending'; sub "$S1" '^session:.*' 'session: 20202020-2020-2020-2020-202020202020'
[ "$(startable)" = "[False, False]" ] && ok "start: not offered once a chat was opened for it" || bad "start: has session $(startable)"
# goto --desktop: the desktop app's own id for a CLI session.
DD="$T/desk/claude-code-sessions/acct/org"; mkdir -p "$DD"
echo '{"sessionId":"local_aaaa","cliSessionId":"20202020-2020-2020-2020-202020202020","lastActivityAt":5}' > "$DD/local_aaaa.json"
echo '{"sessionId":"local_old","cliSessionId":"20202020-2020-2020-2020-202020202020","lastActivityAt":1}' > "$DD/local_old.json"
echo 'not json' > "$DD/local_bad.json"
out=$(FLOW_DESKTOP_DIR="$T/desk" $FLOW goto "$S1" --desktop 2>&1)
[ "$out" = "OPEN claude://code/continue?session=local_aaaa" ] && ok "goto --desktop: the newest desktop chat for the session" || bad "goto desktop: $out"
out=$(FLOW_DESKTOP_DIR="$T/desk" $FLOW goto 21212121-2121-2121-2121-212121212121 --desktop 2>&1); code=$?
[ $code = 3 ] && echo "$out" | grep -q "claude --resume 21212121" && ok "goto --desktop: unknown chat gives the resume command, exit 3" || bad "goto desktop unknown ($code): $out"

# The plugin's Stop hook names this very flow.py through ${CLAUDE_PLUGIN_ROOT}.
PJ="$HERE/../../../hooks/hooks.json"
if [ -f "$PJ" ]; then
  cmd=$(python3 -c "import json; print(json.load(open('$PJ'))['hooks']['Stop'][0]['hooks'][0]['command'])")
  root=$(cd "$HERE/../../.." && pwd)
  resolved=$(echo "$cmd" | sed "s#\${CLAUDE_PLUGIN_ROOT}#$root#")
  echo "$resolved" | grep -q "$root/skills/session-flow/scripts/flow.py\" hook-stop" && [ -f "$root/skills/session-flow/scripts/flow.py" ] && ok "plugin: Stop hook path resolves to flow.py" || bad "plugin hook: $resolved"
fi

# Hidden folder and old-name migration (1.1.0).
has "$T/proj/.session-flow-note/INDEX.md" "^# Session flow: proj$" "index: title names the project"
M="$T/mig"; mkdir -p "$M"; git -C "$M" init -q; printf 'node_modules\nsession-flow-note/\n' > "$M/.gitignore"
MN=$(CLAUDE_CODE_SESSION_ID=30303030-3030-3030-3030-303030303030 $FLOW new "$M" "Old job" --type feature)
mv "$M/.session-flow-note" "$M/session-flow-note"
OLDP="$M/session-flow-note/old-job/NOTE.md"
$FLOW status "$M" | grep -q "Old job" && ok "migrate: status finds an old folder" || bad "migrate: status"
[ -d "$M/.session-flow-note" ] && [ ! -e "$M/session-flow-note" ] && ok "migrate: old folder moved to the hidden one" || bad "migrate: folder not moved"
has "$M/.gitignore" "^\.session-flow-note/$" "migrate: gitignore line renamed"
[ "$(grep -c 'session-flow-note' "$M/.gitignore")" = 1 ] && ok "migrate: no second gitignore line" || bad "migrate: gitignore lines: $(cat "$M/.gitignore")"
$FLOW add "$OLDP" "Child via old path" >/dev/null && [ -f "$M/.session-flow-note/old-job/1-child-via-old-path/NOTE.md" ] && ok "migrate: an old note path still works" || bad "migrate: old note path"

# ---------- task types and session names (1.2.0) ----------
TY="$T/types"; mkdir -p "$TY"
$FLOW new "$TY" "No type" >/dev/null 2>&1 && bad "type: new refused with no --type" || ok "type: new refused with no --type"
$FLOW new "$TY" "Bad type" --type bogus >/dev/null 2>&1 && bad "type: new refused with a bad --type" || ok "type: new refused with a bad --type"
F=$(CLAUDE_CODE_SESSION_ID=40404040-4040-4040-4040-404040404040 $FLOW new "$TY" "Dark mode" --type feature)
has "$F" "^type: feature$" "type: stored in the root's header"
I=$(CLAUDE_CODE_SESSION_ID=41414141-4141-4141-4141-414141414141 $FLOW new "$TY" "Faster load" --type improvement)
has "$I" "^type: improve$" "type: 'improvement' is stored as improve"
F1=$($FLOW add "$F" "Toggle in settings"); has "$F1" "^type: feature$" "type: a feature's subtask defaults to feature"
F2=$($FLOW add "$F" "Toggle forgets choice" --type fix); has "$F2" "^type: fix$" "type: add --type fix"
I1=$($FLOW add "$I" "Cache themes"); has "$I1" "^type: improve$" "type: an improvement's subtask takes its type"
$FLOW add "$F" "Bad child" --type bogus >/dev/null 2>&1 && bad "type: add refused with a bad --type" || ok "type: add refused with a bad --type"
nm() { python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; print(flow.Note('$1').session_name())"; }
[ "$(nm "$F")" = "feat[A1]: Dark mode" ] && ok "name: feature root is 'feat[A1]: <job>'" || bad "name feat: $(nm "$F")"
[ "$(nm "$F1")" = "feat[A1.1]: Toggle in settings" ] && ok "name: feature subtask is 'feat[A1.1]: <name>'" || bad "name feat child: $(nm "$F1")"
[ "$(nm "$F2")" = "fix[A1.2]: Toggle forgets choice" ] && ok "name: fix is 'fix[A1.2]: <name>'" || bad "name fix: $(nm "$F2")"
[ "$(nm "$I")" = "improve[A2]: Faster load" ] && ok "name: improvement is 'improve[A2]: <name>'" || bad "name improve: $(nm "$I")"
OLD="$T/types/.session-flow-note/old/NOTE.md"; mkdir -p "$(dirname "$OLD")"
printf -- '---\njob: Old job\nstatus: working\nsession: \n---\n# Old job\n\n## Task\nx\n' > "$OLD"
[ "$(nm "$OLD")" = "[A3] Old job" ] && ok "name: an older note with no type gets a code and no prefix" || bad "name old: $(nm "$OLD")"
has "$OLD" "^code: A3$" "code: an older root gets the next code on first read"
OC=$($FLOW add "$OLD" "Old child"); has "$OC" "^type: $" "type: an older root gives its subtask no type"
# Terminal openers pass the name with claude --name; manual steps show it too.
$FLOW config opener iterm >/dev/null
out=$(CLAUDE_CODE_ENTRYPOINT=cli $FLOW split "$F" 2>&1)
echo "$out" | grep -q "claude --session-id [0-9a-f-]* --name .*feat\\[A1.1\\]: Toggle in settings" && ok "name: the terminal opener runs claude --name" || bad "name opener: $out"
$FLOW config opener --unset >/dev/null
sub "$F" '^status: .*' 'status: working'
out=$(FLOW_MANUAL=1 $FLOW split "$F" 2>&1)
echo "$out" | grep -q "claude --name 'feat\[A1.1\]: Toggle in settings'" && ok "name: the manual step's terminal command names the chat" || bad "name manual: $out"
# hook-title: names a chat that owns a note; quiet for other chats.
ht() { python3 -c "import json,sys; print(json.dumps({'hook_event_name': sys.argv[1], 'session_id': sys.argv[2], 'cwd': sys.argv[3], 'prompt': sys.argv[4]}))" "$@" | $FLOW hook-title; }
out=$(ht SessionStart 40404040-4040-4040-4040-404040404040 "$TY" "")
echo "$out" | python3 -c "import json,sys; d=json.load(sys.stdin)['hookSpecificOutput']; sys.exit(0 if d=={'hookEventName':'SessionStart','sessionTitle':'feat[A1]: Dark mode'} else 1)" && ok "hook-title: SessionStart gives sessionTitle 'feat[A1]: Dark mode'" || bad "hook-title start: $out"
[ -z "$(ht UserPromptSubmit 40404040-4040-4040-4040-404040404040 "$TY" "hello")" ] && ok "hook-title: not again on a later prompt (a name the user gives is kept)" || bad "hook-title repeats"
out=$(ht UserPromptSubmit 42424242-4242-4242-4242-424242424242 "$T" "Run the session-flow skill. Your note: $F2
Start this subtask.")
echo "$out" | grep -q '"sessionTitle": "fix\[A1.2\]: Toggle forgets choice"' && echo "$out" | grep -q '"hookEventName": "UserPromptSubmit"' && ok "hook-title: a first prompt naming a note titles the chat (desktop start)" || bad "hook-title prompt: $out"
out=$(ht UserPromptSubmit 41414141-4141-4141-4141-414141414141 "$TY" "go on")
echo "$out" | grep -q '"sessionTitle": "improve\[A2\]: Faster load"' && ok "hook-title: once on the first prompt of a chat that owns a note" || bad "hook-title once: $out"
[ -z "$(ht SessionStart 43434343-4343-4343-4343-434343434343 "$TY" "")" ] && ok "hook-title: quiet for a chat with no note" || bad "hook-title no note"
[ -z "$(echo 'not json' | $FLOW hook-title)" ] && ok "hook-title: bad input is ignored" || bad "hook-title bad input"
# ---------- cold-chat handoff and flow write (1.5.0) ----------
CD="$T/cold"; mkdir -p "$CD"
CS=60606060-6060-6060-6060-606060606060
CN=$(CLAUDE_CODE_SESSION_ID=$CS $FLOW new "$CD" "Cold job" --type perf --task "Do it.")
! grep -q "<!--" "$CN" && ok "new: note has no hint comments" || bad "new: hint comments"
CT="$T/cold.jsonl"
old=$(python3 -c "import datetime as d; print((d.datetime.now(d.timezone.utc)-d.timedelta(hours=2)).strftime('%Y-%m-%dT%H:%M:%S.000Z'))")
echo "{\"type\":\"assistant\",\"timestamp\":\"$old\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"Last reply here.\"}],\"usage\":{\"input_tokens\":5,\"cache_read_input_tokens\":110000,\"cache_creation_input_tokens\":10000,\"cache_creation\":{\"ephemeral_1h_input_tokens\":10000}}}}" > "$CT"
$FLOW config modules.meter false >/dev/null
ph() { echo "{\"hook_event_name\":\"UserPromptSubmit\",\"session_id\":\"$CS\",\"transcript_path\":\"$CT\",\"cwd\":\"$CD\",\"prompt\":\"$1\"}" | $FLOW hook-title; }
out=$(ph "next step please"); echo "$out" | grep -q '"decision": "block"' && echo "$out" | grep -q "went cold" && ok "cold chat: the first prompt is blocked with a handoff offer" || bad "cold block: $out"
out=$(ph "next step please"); ! echo "$out" | grep -q '"decision"' && ok "cold chat: sent again, it goes through" || bad "cold twice: $out"
out=$(ph "/help"); ! echo "$out" | grep -q '"decision"' && ok "cold chat: slash commands are never blocked" || bad "cold slash: $out"
out=$(ph "handoff"); echo "$out" | grep -q "handed off" && echo "$out" | grep -q "DRY open (relay): $CN" && ok "cold chat: 'handoff' relays with no model call" || bad "cold handoff: $out"
has "$CN" "Last reply here." "cold handoff: the last reply is quoted in the Handoff"
has "$CN" "^handovers: $CS$" "cold handoff: the old chat is in handovers"
$FLOW config cold_handoff 0 >/dev/null
sub "$CN" '^session: .*' "session: $CS"; rm -f "$CLAUDE_CONFIG_DIR/session-flow/cold/$CS"
out=$(ph "next"); ! echo "$out" | grep -q '"decision"' && ok "cold chat: cold_handoff 0 turns it off" || bad "cold off: $out"
$FLOW config cold_handoff --unset >/dev/null
# context meter (1.8.0): its band button is the cold offer, so the prompt hook stays quiet
$FLOW config modules.meter true >/dev/null
sub "$CN" '^session: .*' "session: $CS"; rm -f "$CLAUDE_CONFIG_DIR/session-flow/cold/$CS"
out=$(ph "next step please"); ! echo "$out" | grep -q '"decision"' && ok "meter on: the prompt hook offers nothing (the band does)" || bad "meter on cold: $out"
out=$(ph "handoff"); echo "$out" | grep -q "handed off" && ok "meter on: the word 'handoff' still relays" || bad "meter on handoff: $out"
m=$(cd "$CD" && CLAUDE_CODE_SESSION_ID=$CS FLOW_TRANSCRIPT=$CT $FLOW meter)
echo "$m" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['tokens']==120005 and d['ttl']==3600 and d['limit']==150000 and d['cold']==100000 and d['note'] and d['when']>0" && ok "meter: tokens, ttl, limit, cold size and note in one JSON line" || bad "meter json: $m"
sub "$CN" '^session: .*' "session: $CS"
out=$(cd "$CD" && CLAUDE_CODE_SESSION_ID=$CS FLOW_TRANSCRIPT=$CT $FLOW handoff 2>&1); echo "$out" | grep -q "DRY open (relay): .*cold-job/NOTE.md" && ok "handoff: writes a Handoff and relays with no model call" || bad "handoff cmd: $out"
has "$CN" "no model call" "handoff: the Handoff says it was written by flow.py"
ND="$T/nonote"; mkdir -p "$ND"; NS=70707070-7070-7070-7070-707070707070
out=$(cd "$ND" && CLAUDE_CODE_SESSION_ID=$NS FLOW_TRANSCRIPT=$CT $FLOW handoff 2>&1); NN=$(ls "$ND"/.session-flow-note/*/NOTE.md 2>/dev/null | head -1)
[ -n "$NN" ] && echo "$out" | grep -q "DRY open (relay): .*chat-70707070/NOTE.md" && ok "handoff: a chat with no note gets one first, then relays" || bad "handoff no note: $out"
sub "$CT" '"cache_read_input_tokens":110000' '"cache_read_input_tokens":50000'
$FLOW config modules.meter false >/dev/null
out=$(ph "next"); ! echo "$out" | grep -q '"decision"' && ok "cold chat: a small chat is not blocked" || bad "cold small: $out"
$FLOW write "$CN" Work "First line." >/dev/null; $FLOW write "$CN" Work "Second line." >/dev/null
has "$CN" "First line." "write: Work is added to"; has "$CN" "Second line." "write: Work keeps earlier lines"
$FLOW write "$CN" Result "Old result." >/dev/null; echo "New result." | $FLOW write "$CN" Result >/dev/null
grep -q "Old result." "$CN" && bad "write: Result is replaced" || ok "write: Result is replaced (text from stdin)"
$FLOW write "$CN" "Children's results" "x" >/dev/null 2>&1 && bad "write refuses flow.py's own sections" || ok "write refuses flow.py's own sections"

# ---------- fixes and improvements as children of any session (1.2.0) ----------
FX="$T/fixes"; mkdir -p "$FX"
export CLAUDE_CODE_SESSION_ID=50505050-5050-5050-5050-505050505050
R=$($FLOW new "$FX" "Search box" --type feature --task "Add a search box.")
R1=$($FLOW add "$R" "Input field"); R2=$($FLOW add "$R" "Results list")
$FLOW split "$R" >/dev/null
# A fix on a running note: it waits, the fix runs, then the note is woken (as for any subtask).
export CLAUDE_CODE_SESSION_ID=51515151-5151-5151-5151-515151515151
$FLOW claim "$R1" >/dev/null
R1F=$($FLOW add "$R1" "Input loses focus" --type fix --task "Keep focus after typing.")
has "$R1F" "^type: fix$" "fix on a running note: type fix"
out=$($FLOW split "$R1")
echo "$out" | grep -q "DRY open (start): $R1F" && [ "$(st "$R1")" = waiting ] && ok "fix on a running note: it starts and the note waits" || bad "fix running split: $out"
export CLAUDE_CODE_SESSION_ID=52525252-5252-5252-5252-525252525252
$FLOW claim "$R1F" >/dev/null; fill "$R1F" Result "Focus kept."
out=$($FLOW finish "$R1F")
echo "$out" | grep -q "ROLLED UP .*Input field by flow.py" && echo "$out" | grep -q "DRY open (start): $R2" && ok "fix on a running note: flow.py rolls the note up and the next subtask starts" || bad "fix running roll-up: $out"
has "$R1" "1.1 Input loses focus" "fix on a running note: result rolled up into it"
[ "$(st "$R1")" = done ] && ok "fix on a running note: the note then finishes" || bad "fix running note finish"
# A done note takes no plain subtask, only a fix or an improvement.
$FLOW add "$R1" "More stuff" >/dev/null 2>&1 && bad "done note refuses a plain subtask" || ok "done note refuses a plain subtask"
$FLOW add "$R1" "More stuff" --type feature >/dev/null 2>&1 && bad "done note refuses a feature subtask" || ok "done note refuses a feature subtask"
# R2 is now running; meanwhile R1 (done) gets a fix and an improvement.
R1G=$($FLOW add "$R1" "Clear button missing" --type fix --task "Add a clear button.")
R1H=$($FLOW add "$R1" "Faster typing" --type improve)
[ "$(st "$R1")" = done ] && [ "$(st "$R1G")" = pending ] && ok "fix on a finished note: added, the note stays done" || bad "fix done add"
out=$($FLOW split "$R1")
echo "$out" | grep -q "DRY open (start): $R1G" && ok "fix on a finished note: split starts it" || bad "fix done split: $out"
echo "$out" | grep -q "STARTED: " && ! echo "$out" | grep -q WAITING && ok "fix on a finished note: the note is not told to wait" || bad "fix done no wait: $out"
[ "$(st "$R1")" = done ] && ok "fix on a finished note: split leaves it done" || bad "fix done split status: $(st "$R1")"
export CLAUDE_CODE_SESSION_ID=53535353-5353-5353-5353-535353535353
$FLOW claim "$R1G" >/dev/null; fill "$R1G" Result "Clear button added."; fill "$R1G" "Gist out" "Clear is in input.tsx."
out=$($FLOW finish "$R1G")
echo "$out" | grep -q "DRY open (start): $R1H" && ok "fix on a finished note: the next fix/improvement starts after it" || bad "fix done next: $out"
has "$R1H" "Clear is in input.tsx." "fix on a finished note: gist passed to the next one"
export CLAUDE_CODE_SESSION_ID=54545454-5454-5454-5454-545454545454
$FLOW claim "$R1H" >/dev/null; fill "$R1H" Result "Typing is faster."
out=$($FLOW finish "$R1H")
echo "$out" | grep -q "ROLLED UP into" && ! echo "$out" | grep -q "DRY wake" && ok "fix on a finished note: no wake into the finished chat" || bad "fix done wake: $out"
echo "$out" | grep -q "DRY open" && bad "fix on a finished note: opened something else: $out" || ok "fix on a finished note: nothing else opens"
[ "$(st "$R1")" = done ] && ok "fix on a finished note: the note stays done" || bad "fix done stays done"
has "$R1" "Clear button added." "fix on a finished note: result in its Children's results"
has "$R1" "Typing is faster." "improvement on a finished note: result in its Children's results"
[ "$(st "$R")" = waiting ] && [ "$(st "$R2")" = pending ] && ok "fix on a finished note: the feature and its other subtasks are untouched" || bad "fix done ancestors: $(st "$R") $(st "$R2")"
grep -q "Clear button added." "$R" && bad "fix on a finished note: rolled into the root" || ok "fix on a finished note: does not roll up past its note"
# A fix on a finished root (the whole job done): stays complete, no JOB COMPLETE again.
export CLAUDE_CODE_SESSION_ID=55555555-5555-5555-5555-555555555555
Q=$($FLOW new "$FX" "Tiny job" --type feature); fill "$Q" Result "Done."; $FLOW finish "$Q" >/dev/null
QF=$($FLOW add "$Q" "Typo" --type fix)
$FLOW split "$Q" >/dev/null; [ "$(st "$Q")" = done ] && ok "fix on a finished root: root stays done" || bad "fix root split"
export CLAUDE_CODE_SESSION_ID=56565656-5656-5656-5656-565656565656
$FLOW claim "$QF" >/dev/null; fill "$QF" Result "Typo fixed."
out=$($FLOW finish "$QF")
echo "$out" | grep -q "ROLLED UP" && ! echo "$out" | grep -q "JOB COMPLETE\|DRY wake" && ok "fix on a finished root: rolls up, no wake" || bad "fix root finish: $out"
# start (the pane's Start chat) works on a pending fix under a done note.
QG=$($FLOW add "$Q" "Second typo" --type fix)
out=$($FLOW start "$QG" --desktop 2>&1); [ $? -eq 3 ] && echo "$out" | grep -q '"name": "fix\[A2.2\]: Second typo"' && ok "start: a fix under a done note can be started by hand" || bad "start fix done: $out"

# Guided sidebar steps: in the desktop app, claiming a note leaves the one manual sidebar step.
mkdir -p "$T/side"; SB="$CLAUDE_CONFIG_DIR/session-flow/pending"
sbstep() { python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print('|'.join(s['text'] for s in d['steps'] if s['kind']=='sidebar'))" "$SB/$1.json" 2>/dev/null; }
export CLAUDE_CODE_SESSION_ID=60606060-6060-6060-6060-606060606060
SR=$(FLOW_DRY=0 FLOW_MANUAL=1 $FLOW new "$T/side" "Dark mode" --type feature)
D=$(sed -n 's/^started: \(..........\).*/\1/p' "$SR")
[ -z "$(sbstep 60606060-6060-6060-6060-606060606060)" ] && ok "sidebar: a feature's mother session gets no section step" || bad "sidebar root: $(sbstep 60606060-6060-6060-6060-606060606060)"
SC=$($FLOW add "$SR" "Toggle")
export CLAUDE_CODE_SESSION_ID=61616161-6161-6161-6161-616161616161
FLOW_DRY=0 FLOW_MANUAL=1 $FLOW claim "$SC" >/dev/null; FLOW_DRY=0 FLOW_MANUAL=1 $FLOW claim "$SC" >/dev/null
[ "$(sbstep 61616161-6161-6161-6161-616161616161)" = "In the sidebar, nest this chat under \"feat[A1]: Dark mode\"." ] && ok "sidebar: a child is nested under its parent, once" || bad "sidebar child: $(sbstep 61616161-6161-6161-6161-616161616161)"
export CLAUDE_CODE_SESSION_ID=62626262-6262-6262-6262-626262626262
FLOW_DRY=0 FLOW_MANUAL=1 $FLOW new "$T/side" "Login timeout" --type fix >/dev/null
[ -z "$(sbstep 62626262-6262-6262-6262-626262626262)" ] && ok "sidebar: a standalone fix has no section step" || bad "sidebar standalone fix"
export CLAUDE_CODE_SESSION_ID=63636363-6363-6363-6363-636363636363
SR2=$(FLOW_DRY=0 CLAUDE_CODE_ENTRYPOINT=cli $FLOW new "$T/side" "Terminal job" --type feature)
[ -z "$(sbstep 63636363-6363-6363-6363-636363636363)" ] && ok "sidebar: no step in a terminal" || bad "sidebar terminal"

# ---------- task codes and more types (1.4.0) ----------
CD="$T/codes"; mkdir -p "$CD"
python3 - "$HERE" <<'PYC' && ok "code: A1..A9, B1.., Z9, AA1 and back" || bad "code_for / code_index"
import sys; sys.path.insert(0, sys.argv[1]); import flow
want = {0: "A1", 8: "A9", 9: "B1", 17: "B9", 233: "Z9", 234: "AA1"}
assert all(flow.code_for(i) == c for i, c in want.items()), [flow.code_for(i) for i in want]
assert all(flow.code_index(flow.code_for(i)) == i for i in range(600))
assert flow.code_index("x1") == -1 and flow.code_index("A0") == -1
assert flow.full_code("A1", "2.1") == "A1.2.1" and flow.full_code("", "2") == ""
PYC
J1=$($FLOW new "$CD" "One" --type feature); J2=$($FLOW new "$CD" "Two" --type docs)
for i in 3 4 5 6 7 8 9 10; do JL=$($FLOW new "$CD" "Job $i" --type chore); done
has "$J1" "^code: A1$" "code: the first job of a project is A1"
has "$J2" "^code: A2$" "code: the next job is A2"
has "$JL" "^code: B1$" "code: the tenth job is B1"
has "$J2" "^type: docs$" "type: docs is stored as docs"
[ "$(nm "$J2")" = "docs[A2]: Two" ] && ok "name: docs job is 'docs[A2]: <job>'" || bad "name docs: $(nm "$J2")"
for t in feat fix improve enhance refactor docs test perf style build ci chore revert other; do
  $FLOW new "$CD" "T $t" --type $t >/dev/null 2>&1 || bad "type: --type $t refused"
done; ok "type: all fourteen types accepted"
A1=$($FLOW add "$J1" "Part one"); A2=$($FLOW add "$J1" "Part two" --type test); A21=$($FLOW add "$A2" "Deeper" --type perf)
[ "$(nm "$A1")|$(nm "$A2")|$(nm "$A21")" = "feat[A1.1]: Part one|test[A1.2]: Part two|perf[A1.2.1]: Deeper" ] && ok "code: subtasks follow their position (A1.2.1)" || bad "code children: $(nm "$A1")|$(nm "$A2")|$(nm "$A21")"
# Depth: 3 levels below a job (1, 1.1, 1.1.1); a fourth is refused; old bar codes show as dots.
A211=$($FLOW add "$A21" "Third level" --type fix 2>/dev/null)
[ "$(nm "$A211")" = "fix[A1.2.1.1]: Third level" ] && ok "depth: a third-level subtask is allowed (A1.2.1.1)" || bad "depth 3: $(nm "$A211")"
out=$($FLOW add "$A211" "Fourth level" 2>&1); rc=$?
[ $rc -ne 0 ] && echo "$out" | grep -q "deepest level" && echo "$out" | grep -q "to-do items" && ! ls -d "$(dirname "$A211")"/1-* >/dev/null 2>&1 && ok "depth: flow add below level 3 is refused, nothing made" || bad "depth 4 ($rc): $out"
mkdir -p "$(dirname "$A211")/1-hand-made"; printf -- '---\njob: Hand made\nstatus: pending\n---\n' > "$(dirname "$A211")/1-hand-made/NOTE.md"
ttj() { $FLOW tree --json "$CD/.session-flow-note" | python3 -c "import json,sys; d=json.load(sys.stdin); jobs={j['name']: j for j in d['projects'][0]['jobs']}; print(eval(sys.argv[1]))" "$1"; }
[ "$(ttj 'jobs["One"]["code"], jobs["One"]["title"], jobs["One"]["children"][1]["children"][0]["code"], jobs["One"]["children"][1]["children"][0]["title"]')" = "('A1', 'feat[A1]: One', 'A1.2.1', 'perf[A1.2.1]: Deeper')" ] && ok "tree: code and title per note" || bad "tree code: $(ttj 'jobs["One"]["code"], jobs["One"]["title"]')"
[ "$(ttj 'len(jobs["One"]["children"][1]["children"][0]["children"][0]["children"])')" = "0" ] && ok "tree: draws at most 3 levels below a job" || bad "tree depth cap"
# A done note takes any type but feature.
fill "$A1" Result "Done."; sub "$A1" '^status: .*' 'status: done'
$FLOW add "$A1" "More" --type feature >/dev/null 2>&1 && bad "done note refuses a feature (codes)" || ok "done note still refuses a feature"
$FLOW add "$A1" "Write docs" --type docs >/dev/null && ok "done note takes a docs subtask" || bad "done note docs"
# Codes stay once given, and old roots get the next ones in start order.
OC1="$CD/.session-flow-note/zz-old/NOTE.md"; OC2="$CD/.session-flow-note/aa-older/NOTE.md"; mkdir -p "$(dirname "$OC1")" "$(dirname "$OC2")"
printf -- '---\njob: Old\ntype: fix\nstatus: done\nstarted: 2020-01-02 10:00\n---\n# Old\n' > "$OC1"
printf -- '---\njob: Older\ntype: fix\nstatus: done\nstarted: 2020-01-01 10:00\n---\n# Older\n' > "$OC2"
$FLOW index "$CD" >/dev/null
N=$(sed -n 's/^code: //p' "$JL"); has "$JL" "^code: B1$" "code: kept once given"
C1=$(sed -n 's/^code: //p' "$OC1"); C2=$(sed -n 's/^code: //p' "$OC2")
python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; sys.exit(0 if flow.code_index('$C2') + 1 == flow.code_index('$C1') else 1)" && ok "code: old roots get the next codes in start order ($C2, $C1)" || bad "code old order: $C2 $C1"
grep -q "\*\*$C1 Old\*\*" "$CD/.session-flow-note/INDEX.md" && ok "index: jobs listed with their code" || bad "index code"

# ---------- model router and picker (1.6.0) ----------
MR="$T/mr"; mkdir -p "$MR"
MJ=$(CLAUDE_CODE_SESSION_ID=16161616-1616-1616-1616-161616161616 $FLOW new "$MR" "Router job" --type feature --task "Add a login page." 2>"$T/mr.err")
grep -q "Suggested: Opus 5.5 · medium (feat, M)" "$T/mr.err" && ok "router: new prints the suggestion on stderr" || bad "router new: $(cat "$T/mr.err")"
has "$MJ" "suggested: opus/medium (feat, M)" "router: new stores the suggestion in the header"
MD=$($FLOW add "$MJ" "Docs" --type docs --task "Fix a typo in the README." 2>"$T/mr.err")
case "$MD" in */1-docs/NOTE.md) ok "router: add still prints only the path on stdout";; *) bad "router add stdout: $MD";; esac
grep -q "Suggested: Haiku 5.5 · medium (docs, S)" "$T/mr.err" && ok "router: a small docs subtask is suggested Haiku · medium" || bad "router docs: $(cat "$T/mr.err")"
MB=$($FLOW add "$MJ" "Store" --task "Investigate the security of the token store in src/auth/store.ts." 2>/dev/null)
has "$MB" "suggested: opus/medium (feat, L)" "router: security work is L, Opus · medium"
MT=$($FLOW add "$MJ" "Tests" --type test --size S 2>/dev/null)
has "$MT" "suggested: sonnet/low (test, S)" "router: --size overrides the guess"
MW=$($FLOW add "$MJ" "Arch" --task "Design the module layout." 2>/dev/null)
has "$MW" "suggested: opus/medium (feat, design, L)" "router: a design step is Opus · medium"
MS=$($FLOW add "$MJ" "Spec" --task "Design: docs/router.md (read it first). Change flow.py and pane.tsx to add the picker. Done when test_flow.sh passes." 2>/dev/null)
has "$MS" "suggested: sonnet/medium (feat, M, specified)" "router: a specified feature part is Sonnet; a design doc to read is no design job"
python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; t='Change src/a.py so it works. '*60 + 'Done when tests pass.'; assert flow.suggest('feature', t)[:3] == ('sonnet', 'medium', 'M'), flow.suggest('feature', t); assert flow.guess_size('Build (1) a (2) b (3) c (4) d in src/x.py', 'feature') == 'L'" && ok "router: a long Task is not L by length; 4 parts are L" || bad "router: size by length"
MP=$($FLOW add "$MJ" "Picked" --type chore --model opus --effort high 2>/dev/null)
grep -q "^model: opus$" "$MP" && grep -q "^effort: high$" "$MP" && ok "router: add --model/--effort stores a pick" || bad "router add pick"
$FLOW add "$MJ" "Bad" --model gpt4 >/dev/null 2>&1 && bad "router: a bad --model is refused" || ok "router: a bad --model is refused"
[ ! -d "$(dirname "$MJ")/8-bad" ] && ok "router: a refused add leaves no folder" || bad "router: refused add left a folder"
python3 -c "import sys; sys.path.insert(0, '$HERE'); import flow; assert flow.suggest('docs', 'Update docs/all-in-one-design.md wording.')[:2] == ('haiku', 'medium'), flow.suggest('docs', 'Update docs/all-in-one-design.md wording.')" && ok "router: a file name is not a design word" || bad "router: file name counted as design"
out=$($FLOW model "$MD"); echo "$out" | grep -q "Suggested: Haiku 5.5 · medium" && ok "model: shows the suggestion" || bad "model show: $out"
out=$($FLOW model "$MD" sonnet); echo "$out" | grep -q "Model: Sonnet 5.5 · medium (picked; suggested Haiku 5.5 · medium)" && ok "model: a pick with no effort takes medium" || bad "model pick: $out"
out=$($FLOW model "$MD" high); echo "$out" | grep -q "Sonnet 5.5 · high (picked" && ok "model: an effort alone keeps the picked model" || bad "model effort: $out"
out=$($FLOW model "$MD" --json); echo "$out" | python3 -c "import json,sys; d=json.load(sys.stdin); assert d['model']=='sonnet' and d['effort']=='high' and d['how']=='picked' and d['suggested']['model']=='haiku'" && ok "model --json: pick and suggestion" || bad "model json: $out"
$FLOW model "$MD" gpt4 >/dev/null 2>&1 && bad "model: a bad model is refused" || ok "model: a bad model is refused"
# A manual pick changes what the next chat starts with (terminal opener and manual step).
$FLOW config opener tmux >/dev/null
out=$(CLAUDE_CODE_ENTRYPOINT=cli $FLOW split "$MJ" 2>&1)
echo "$out" | grep -q "MODEL .*Docs: Sonnet 5.5 · high (picked)" && echo "$out" | grep -q -- "--model [^ ]*sonnet[^ ]* --effort [^ ]*high" && ok "split: the next chat starts with the picked model and effort" || bad "split pick: $out"
$FLOW config opener print >/dev/null
$FLOW model "$MD" suggested >/dev/null; grep -q "^model: $" "$MD" && grep -q "^effort: $" "$MD" && ok "model suggested: drops the pick" || bad "model suggested"
sub "$MD" '^session:.*' 'session: '; sub "$MD" '^status:.*' 'status: pending'
out=$($FLOW start "$MD" 2>&1); echo "$out" | grep -q '"model": "haiku", "effort": "medium", "how": "suggested"' && echo "$out" | grep -q -- "--model 'haiku' --effort 'medium'" && ok "start: the manual step carries the suggestion" || bad "start model: $out"
fill "$MD" Handoff "Halfway."; sub "$MD" '^status:.*' 'status: working'; $FLOW model "$MD" opus >/dev/null
out=$($FLOW relay "$MD" --no-retire 2>&1); echo "$out" | grep -q "Pick Opus 5.5 · medium" && ok "relay: the fresh chat starts with the note's pick" || bad "relay pick: $out"
out=$($FLOW tree --json --cwd "$MR"); echo "$out" | python3 -c "
import json,sys
t=json.load(sys.stdin); k=t['projects'][0]['jobs'][0]['children']
assert k[0]['model']['model']=='opus' and k[0]['model']['how']=='picked' and k[0]['model']['suggested']=='Haiku 5.5 · medium', k[0]['model']
assert k[1]['model']['how']=='suggested' and k[1]['model']['why']=='feat, L'" && ok "tree --json: each note's model, effort and suggestion" || bad "tree model: $out"
$FLOW config router false >/dev/null
MO=$($FLOW add "$MJ" "Off" 2>"$T/mr.err"); grep -q "^suggested: $" "$MO" && grep -q "router off" "$T/mr.err" && ok "router off: no suggestion, default model" || bad "router off: $(cat "$T/mr.err")"
$FLOW config router --unset >/dev/null
out=$($FLOW apply-userconfig '{"router": false}'); echo "$out" | grep -q 'SET router = false' && [ "$($FLOW config router)" = false ] && ok "apply-userconfig: the Model router question turns it off" || bad "userconfig router: $out"
$FLOW config router --unset >/dev/null

# modules switches (1.7.0): progress on by default, set per module, bad values refused
$FLOW config modules --unset >/dev/null
[ "$($FLOW config modules)" = '{"flow": true, "progress": true, "meter": true, "shape": false, "inventory": true, "replay": true, "reflect": false}' ] && ok "config: modules default has flow, progress, meter, inventory and replay on, shape and reflect off" || bad "modules default: $($FLOW config modules)"
$FLOW config modules.inventory false >/dev/null && [ "$($FLOW config modules.inventory)" = false ] && [ "$($FLOW config modules.flow)" = true ] && ok "config: modules.inventory off, flow still on" || bad "modules.inventory: $($FLOW config modules)"
$FLOW config modules --unset >/dev/null
$FLOW config modules.progress false >/dev/null && [ "$($FLOW config modules.progress)" = false ] && ok "config: modules.progress false" || bad "modules.progress false"
$FLOW config modules.progress maybe >/dev/null 2>&1 && bad "config: modules.progress maybe is accepted" || ok "config: a non-boolean module switch is refused"
$FLOW config modules --unset >/dev/null; [ "$($FLOW config modules.progress)" = true ] && ok "config: modules --unset restores progress on" || bad "modules unset"
$FLOW config reflect.folder "~/notes/rules" >/dev/null; [ "$($FLOW config reflect.folder)" = '"~/notes/rules"' ] && ok "config: reflect.folder is stored" || bad "reflect.folder: $($FLOW config reflect.folder)"
$FLOW config reflect '{"folder": 3}' >/dev/null 2>&1 && bad "reflect: a non-string folder was taken" || ok "config: a non-string reflect.folder is refused"
$FLOW config reflect --unset >/dev/null; [ "$($FLOW config reflect.folder)" = '""' ] && ok "config: reflect --unset leaves the folder empty" || bad "reflect unset"

HJ="$HERE/../../../hooks/hooks.json"
if [ -f "$HJ" ]; then
  python3 - "$HJ" <<'PYJ' && ok "plugin: SessionStart and UserPromptSubmit run flow.py hook-title" || bad "plugin: title hooks missing"
import json, sys
h = json.load(open(sys.argv[1]))["hooks"]
for ev in ("SessionStart", "UserPromptSubmit"):
    cmd = h[ev][0]["hooks"][0]["command"]
    assert cmd.endswith('/skills/session-flow/scripts/flow.py" hook-title'), cmd
PYJ
fi

echo; echo "$pass passed, $fail failed"; rm -rf "$T"; [ $fail -eq 0 ]
