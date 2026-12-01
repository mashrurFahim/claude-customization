---
name: session-flow
description: The one fixed, ordered way every session works. Each job gets its own session and a note at <project>/session-flow-note/<job>/NOTE.md. Subtasks run one at a time, in order, each in its own new session, and a parent session waits until all its subtasks are done. When a job splits, something new comes up, or a fix, revamp or sub-feature is needed, it becomes a subtask. At the token limit a session hands off to a fresh one. A finished session writes its result into its note and is retired (its chat goes to a 7-day trash), and results roll up to the root note. Use at the start of any new job, when a message says "Run the session-flow skill", when work needs to split into steps, when a subtask or fix comes up, when any session's work is done (wrap up, close out, hand off, finish, or archive or delete a session), and when a hook says the chat hit the token limit; in any words, or /session-flow.
---

# Session flow

One job per session. Steps run **one at a time, in order**. The user only deals with the notes; sessions come and go by themselves.

```
fix-login-bug/NOTE.md          A     (root: in the end, the whole job is in this note)
  1-find-cause/NOTE.md         A1
    1-read-logs/NOTE.md        A11
    2-reproduce/NOTE.md        A12
  2-patch-and-test/NOTE.md     A2
```

Order: A splits → A1 starts → A1 splits → A11 → A12 → A1 wakes, rolls up, finishes → A2 → A wakes, rolls up, finishes. A parent never finishes before its children.

**`scripts/flow.py` makes every "what next" decision** (which session opens, which one wakes, which one is retired). Never do those by hand, never open or delete sessions any other way, and never skip a step because it looks unneeded. In this file, `flow` means `python3 <this skill's folder>/scripts/flow.py`.

## The note

Each note has a header (`job`, `status`, `session`, `iterm`, `folder`, dates) and these sections:

| Section | Who writes it |
|---|---|
| Task | whoever created the note: what to do, and when it is done |
| Gist in | flow.py: the previous sibling's Gist out |
| Work | this session: a short log of what it did and decided, files touched |
| Result | this session, required before finishing: what was delivered, where, how to use it |
| Gist out | this session: what the next step needs, in a few lines |
| Children's results | flow.py: each subtask's Result as it finishes |
| Handoff | this session, only at the token limit |

Status: `pending` (not started), `working`, `waiting` (on its subtasks), `done`. Only flow.py changes the header.

Write for an agent that has never seen this chat: facts, paths, decisions and why. No secrets.

## 1. Start

**A message says "Run the session-flow skill. Your note: <path>":**
1. `flow claim "<note>"`
2. Read the note, then only the files it names. Don't reread old chats.
3. Do what the message says: start the Task, continue from the Handoff, or roll up (step 5).

**A new job, with no note yet:**
1. Find the project root: the git root, or the project folder under one of the projects folders in the user's CLAUDE.md "Skill setup". If the job belongs to another project, or is a different job from this chat's, use `session-sort` step 5 first.
2. `flow new "<project root>" "<job name, plain and readable>" --task "<the ask in the user's own words, and when it is done>"`. It prints the note path. This session is now the root. Notes are local to this machine: in a git repo, `flow new` adds `session-flow-note/` to the repo's `.gitignore` unless a rule already ignores it.
3. If `<project>/session-flow-note/INDEX.md` shows open jobs, mention them in one line, so nothing is forgotten.

## 2. Work

- Do only this note's Task. Log key steps and decisions under **Work** as you go: a few lines, not a diary.
- Before the first file edit, decide: is this one step, or several? Split (step 3) when the Task has 2 or more parts that each need real work, or one part would take most of a session.

## 3. Split into subtasks

When the job splits, **or** something new comes up, **or** finished work needs a fix, a revamp or a sub-feature:

1. For each step, in the order it must run: `flow add "<note>" "<step name>" --task "<what to do, the inputs with paths, and when it is done>"`. A new item that comes up later is added the same way, at the end, and runs after the ones before it. (If it must run earlier, say so in one line to the user, and add it anyway at the end; order is never changed.)
2. Write in **Work** why you split.
3. `flow split "<note>"`. This note now waits, and the first open subtask starts in a new session.
4. **Stop.** End your turn with one line: "Waiting for subtasks: <names>." Do nothing more in this session until it is woken.

Small items that need only a few minutes and belong to this Task (a typo, one line) are done here, not split.

Fixes found **while working on a subtask** that belong to that subtask's own Task are done inside it. A fix to something **already finished** (or another part of the job) is `flow add` on the note that owns that part, so it runs next in order.

## 4. Finish

When the Task's "done when" holds:

0. If this chat has no note yet (it began before session-flow, or as a quick chat), start one first: `flow new` (step 1), then fill Task and Work from the conversation.

1. Check that the claims are true now: files exist, tests pass, the branch is pushed. Write "not confirmed" for anything you couldn't check.
2. Fill **Result** and **Gist out**.
3. `flow finish "<note>"`. It refuses while a subtask is open or Result is empty; fix that and run it again. Then it rolls your Result up into the parent, starts the next subtask or wakes the parent (or reports the job complete), and retires this session.
4. Reply with at most 4 lines: what was done, the note path, and what flow.py printed (the next session that opened, and the MANUAL STEP the user must take). Nothing after that. The chat stays open until the user closes it: in the terminal, flow.py tells them to type `/exit`.

## 5. Woken: roll up

When woken with "All your subtasks are done":
1. Read **Children's results** in the note.
2. Do any small joining work the Task still needs (wire parts together, a final check). If something bigger is missing, that is a new subtask (step 3).
3. Finish (step 4). The Result of the root note is the summary of the whole job, written so the user needs no other file.

## 6. Token limit (a hook tells you)

When the Stop hook says the chat hit the token limit (250K by default):
1. If this note has open subtasks, the hook stays quiet: a waiting session never hands off. Otherwise:
2. Write **Handoff**: where the work stands, what is done, the exact next step, files and open questions.
3. `flow relay "<note>"`. A fresh session takes over the same note, and this one is retired.
4. Reply in one line with what flow.py printed.

A chat with no note yet (a plain chat that grew long): start a job for it with `flow new` (step 1), fill its Task, Work and Handoff, then `flow relay`.

## Terminal and desktop app

- **Terminal** (`CLAUDE_CODE_ENTRYPOINT` is `cli` and `~/.claude-shared/hooks/iterm-claude.sh` exists): flow.py opens the next session in a new iTerm tab, wakes a waiting parent by typing into its tab (or resumes it in a new tab if the tab is gone), and retires a finished session by printing a **MANUAL STEP**: type `/exit` to close this chat. The tab is left open, and the chat moves to the trash once the user exits it. Only `flow relay` and `flow retire` (the user asked to delete a chat) type `/exit` into the tab and close it themselves.
- **Desktop app, or company folders** (not tested yet; test it when installing the skill in the desktop app): flow.py prints a **MANUAL STEP** instead: start a new chat in a folder and send a given first message, go back to a parent chat and send a message, or delete this chat. Show the user that step word for word, as the last lines of your reply. flow.py also saves the step in `~/.claude/session-flow/pending/<session id>.json`. With the `session-flow-buttons` mod installed, a band above the prompt turns it into a button: **Start next session** opens a new chat with its first message filled in, and a wake is sent to the parent chat right away.
- Never work around a guard or hook that keeps company work in the desktop app.

## Commands

| Command | What it does |
|---|---|
| `flow status <note or project>` | the tree with each step's status |
| `flow index <project>` | rewrite `session-flow-note/INDEX.md` (open and done jobs) |
| `flow tree --json [<root> ...] [--cwd <dir>]` | every job as JSON for the Chat Inventory mod: notes nested, each with a verdict (`running`, `waiting`, `token-limit`, `finished`, `deleted`, `pending`) and its sessions oldest first (earlier ones `handover`). Roots are `session-flow-note` folders (globs allowed); with none, the `ROOTS` list in flow.py. `--cwd <dir>` shows only the project `<dir>` belongs to: under `~/Work/Claude/<Personal\|Company>/<name>` that folder, named `Personal/<name>`; in `~/Work/Claude/Personal` (or `Company`) itself, only its own notes, named `Personal`; elsewhere the git root or `<dir>`. No notes there gives an empty list. Bad notes are skipped |
| `flow retire [<session id>]` | retire a session by hand (the user asked to delete a chat) |
| `flow reap` | trash chats whose process has ended, and empty trash older than 7 days |
| `flow tokens <transcript.jsonl>` | a chat's context size |

`flow relay` keeps the note's session history: the old session id is added to the `handovers:` header field (oldest first) before the new session takes `session:`.

Retired chats wait in `~/.claude/session-flow/trash/<date>/` for 7 days. To bring one back, move its `.jsonl` file back to `~/.claude/projects/<its folder>/`. Actions are logged in `~/.claude/session-flow/flow.log`.

## Settings

- Token limit: `~/.claude/session-flow/config.json` → `{"token_limit": 250000}`. `FLOW_TOKENS` overrides it for one run.
- The Stop hook (once per machine, in `~/.claude/settings.json`):
  ```json
  "Stop": [{ "hooks": [{ "type": "command", "command": "python3 \"$HOME/.claude/skills/session-flow/scripts/flow.py\" hook-stop", "timeout": 10 }] }]
  ```
- `FLOW_DRY=1` prints actions without opening, waking or retiring sessions; `FLOW_MANUAL=1` acts as in the desktop app. `scripts/test_flow.sh` checks the order rules without opening any chats.

## Rules

- One session works at a time. Never run subtasks in parallel. (`objective-sessions` runs in parallel only when the user names it.)
- A parent never finishes while a subtask is open; flow.py refuses.
- Never delete, archive or retire a session in any other way.
- Stop and ask the user before: deleting data, secrets or accounts, paid services, merging to the main branch, deploying.
