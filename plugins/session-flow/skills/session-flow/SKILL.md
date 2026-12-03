---
name: session-flow
description: The one fixed, ordered way every session works. Each job gets its own session and a note at <project>/.session-flow-note/<job>/NOTE.md. Subtasks run one at a time, in order, each in its own new session, and a parent session waits until all its subtasks are done. When a job splits, something new comes up, or a fix, revamp or sub-feature is needed, it becomes a subtask. At the token limit a session hands off to a fresh one. Every job has a type, like a Git commit (feat, fix, improve, docs, refactor ... other), and a task code (A1, A2, ... B1), and its chats are named 'feat[A1]: <name>', 'fix[A1|2]: <name>' and so on. A finished session writes its result into its note and its chat is kept to resume later, and results roll up to the root note. Use at the start of any new job, when a message says "Run the session-flow skill", when work needs to split into steps, when a subtask or fix comes up, when any session's work is done (wrap up, close out, hand off, finish, or archive or delete a session), and when a hook says the chat hit the token limit; in any words, or /session-flow.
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

**`scripts/flow.py` makes every "what next" decision** (which session opens, which one wakes, which one hands off). Never do those by hand, never open or delete sessions any other way, and never skip a step because it looks unneeded. In this file, `flow` means `python3 <this skill's folder>/scripts/flow.py`.

## The note

Each note has a header (`job`, `type`, `code` (a job root's task code), `status`, `session`, `handovers`, `iterm` (the chat's terminal tab), `folder`, dates) and these sections:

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

Type: `feature` (prefix `feat`), `fix`, `improve`, `enhance`, `refactor`, `docs`, `test`, `perf`, `style`, `build`, `ci`, `chore`, `revert` or `other`, like Git (Conventional Commits) types. Code: every job root gets a task code in its project, in start order: `A1` … `A9`, then `B1` … (kept once given, in the root's `code:` header; an older root with none gets the next one when it is first read). A subtask's code adds its position: subtask 2.1 of `A1` is `A1|2|1`. Together they name the chat: `feat[A1]: <job>`, `feat[A1|1]: <subtask>`, `fix[A1|2]: <fix>`, `docs[B1]: <job>`. Terminal tabs open with `claude --name`, and the plugin's `hook-title` hook (SessionStart and UserPromptSubmit) gives the same name to any chat that owns a note, in the terminal and the desktop app.

Write for an agent that has never seen this chat: facts, paths, decisions and why. No secrets.

## 1. Start

**A message says "Run the session-flow skill. Your note: <path>":**
1. `flow claim "<note>"`
2. Read the note, then only the files it names. Don't reread old chats.
3. Do what the message says: start the Task, continue from the Handoff, or roll up (step 5).

**A new job, with no note yet:**
1. Find the project root: the git root of the folder the work is in, or that folder itself when it is not in git. (If the `project_folders` setting lists a parent folder, a direct subfolder of it is the project.) If the job belongs to another project, or is a different job from this chat's, say so in one line and suggest starting it in a new chat in the right folder (a chat-sorting skill such as `session-sort`, when installed, does this).
2. **Ask the user the type** before anything else: one short question with the common types as choices (feature, fix, improvement, enhancement) and the rest named in the "other" choice (refactor, docs, test, perf, style, build, ci, chore, revert, other); skip it only when the user already said which. At the token limit or when finishing a chat that has no note, don't ask: pick the type that fits the work and say it in one line.
3. `flow new "<project root>" "<job name, plain and readable>" --type <type> --task "<the ask in the user's own words, and when it is done>"`. It prints the note path. This session is now the root. Notes are local to this machine: in a git repo, `flow new` adds `.session-flow-note/` to the repo's `.gitignore` unless a rule already ignores it.
4. If `<project>/.session-flow-note/INDEX.md` shows open jobs, mention them in one line, so nothing is forgotten.

## 2. Work

- Do only this note's Task. Log key steps and decisions under **Work** as you go: a few lines, not a diary.
- Before the first file edit, decide: is this one step, or several? Split (step 3) when the Task has 2 or more parts that each need real work, or one part would take most of a session.

## 3. Split into subtasks

When the job splits, **or** something new comes up, **or** finished work needs a fix, a revamp or a sub-feature:

1. For each step, in the order it must run: `flow add "<note>" "<step name>" [--type <type>] --task "<what to do, the inputs with paths, and when it is done>"`. With no `--type` a subtask takes the root's type (a feature's subtasks are `feat[A1|1]:`); give `--type fix`, `--type improve`, `--type docs` and so on for other kinds of work. A new item that comes up later is added the same way, at the end, and runs after the ones before it. (If it must run earlier, say so in one line to the user, and add it anyway at the end; order is never changed.)
2. Write in **Work** why you split.
3. `flow split "<note>"`. This note now waits, and the first open subtask starts in a new session.
4. **Stop.** End your turn with one line: "Waiting for subtasks: <names>." Do nothing more in this session until it is woken.

Small items that need only a few minutes and belong to this Task (a typo, one line) are done here, not split.

Fixes found **while working on a subtask** that belong to that subtask's own Task are done inside it. A fix to something **already finished** (or another part of the job) is `flow add` on the note that owns that part, so it runs next in order.

### A fix or improvement on an existing session

A fix or improvement is a child of the **exact note** (session) that needs it, whether that note is still running or already done:

1. Find the note: `<project>/.session-flow-note/INDEX.md` or `flow status <project>` lists them; for a known chat, it is the note whose `session:` (or `handovers:`) holds that chat's id. Pick the deepest note that owns the broken or weak part, not its feature root.
2. `flow add "<note>" "<name>" --type fix|improve|... --task "<what is wrong or to improve, where, and when it is done>"`. A done note takes any type but `feature`.
3. `flow split "<note>"`. The child starts in a new session.
   - **Running note:** it waits, as for any subtask, and is woken to roll up when the child is done (run this from that note's own chat).
   - **Done note:** it stays `done` (`STARTED:`): nothing reopens, and its feature and ancestors are untouched. When the child finishes, its Result goes into that note's **Children's results** (`ROLLED UP … stays done`), the next pending fix or improvement on it starts, and the finished chat is never woken. This works from any chat.

## 4. Finish

When the Task's "done when" holds:

0. If this chat has no note yet (it began before session-flow, or as a quick chat), start one first: `flow new` (step 1), then fill Task and Work from the conversation.

1. Check that the claims are true now: files exist, tests pass, the branch is pushed. Write "not confirmed" for anything you couldn't check.
2. Fill **Result** and **Gist out**.
3. `flow finish "<note>"`. It refuses while a subtask is open or Result is empty; fix that and run it again. Then it rolls your Result up into the parent, starts the next subtask or wakes the parent (or reports the job complete). This chat is **kept** (never moved to the trash), so it can be resumed later.
4. Reply with at most 4 lines: what was done, the note path, and what flow.py printed (the next session that opened, any MANUAL STEP the user must take, and the KEPT line). Nothing after that. The chat stays open until the user closes it (`/exit` in the terminal); it is kept either way.

## 5. Woken: roll up

When woken with "All your subtasks are done":
1. Read **Children's results** in the note.
2. Do any small joining work the Task still needs (wire parts together, a final check). If something bigger is missing, that is a new subtask (step 3).
3. Finish (step 4). The Result of the root note is the summary of the whole job, written so the user needs no other file.

## 6. Token limit (a hook tells you)

When the Stop hook says the chat hit the token limit (250K by default):
1. If this note has open subtasks, the hook stays quiet: a waiting session never hands off. Otherwise:
2. Write **Handoff**: where the work stands, what is done, the exact next step, files and open questions. If the note was relayed before, write this session's own Handoff below the earlier one; `flow relay` refuses a Handoff left unchanged since the last relay.
3. `flow relay "<note>"`. A fresh session takes over the same note, and this one is retired.
4. Reply in one line with what flow.py printed.

A chat with no note yet (a plain chat that grew long): start a job for it with `flow new` (step 1), fill its Task, Work and Handoff, then `flow relay`.

## Terminal and desktop app

flow.py works out by itself where the chat runs:

- **Terminal** (the chat runs in the `claude` CLI): flow.py opens the next session in a new terminal tab, wakes a waiting parent by typing into its tab (or resumes it with `claude --resume` in a new tab if the tab is gone), and leaves a finished chat open and kept (`KEPT:`): the user types `/exit` when they like, and the chat stays in `claude --resume`. Only `flow relay` and `flow retire` (the user asked to delete a chat) type `/exit` into the tab, close it and move the chat to the trash.
- **Openers** (setting `opener`): `iterm` (iTerm2, macOS), `terminal` (Terminal.app, macOS; a new window), `tmux` (a new tmux window), `print` (no automation: flow.py prints the exact `cd … && claude …` command as a MANUAL STEP). `auto` (the default) picks tmux when the chat runs inside tmux, else iTerm2 or Terminal.app when it runs in one of them, else iTerm2 if installed, else Terminal.app on macOS, else `print` (Linux and WSL without tmux, native Windows). A tab is remembered in the note's `iterm` field: a bare id is iTerm2, `terminal:<tty>` is Terminal.app, `tmux:<pane>` is tmux; waking uses the parent's own kind of tab whatever the opener is now.
- **Desktop app, a desktop-only folder, or the `print` opener**: flow.py prints a **MANUAL STEP** instead: start a new chat in a folder and send a given first message, or go back to a parent chat and send a message. Show the user that step word for word, as the last lines of your reply. flow.py also saves the step in `<config dir>/session-flow/pending/<session id>.json`; the session-flow band above the prompt (part of the session-flow plugin) turns it into a button: **Start next session** opens a new chat with its first message filled in, and a wake is sent to the parent chat right away.
- **Desktop sidebar**: a plugin can't make sidebar sections, nest chats or move them, and flow.py never writes the desktop app's own storage. So when a child chat in the desktop app claims a note (`flow claim`), flow.py leaves one **sidebar step** in its pending file, once per note: *In the sidebar, nest this chat under "<parent's chat name>"* (the feature's dated section is shown only in the job tree pane, not in this step). A job's own root (a feature's mother session, a standalone fix or improvement) gets none. The band shows it with **Copy name** and **Done**. Nothing to do for it in the chat; don't repeat it in your reply.
- **Desktop-only folders** (setting `separation`, off by default): folders listed under `protected` never get terminal tabs, only manual steps, whatever the reason (for example work for another account, such as a company account in the desktop app). Never work around a guard or hook that keeps a folder out of the terminal.

## Commands

| Command | What it does |
|---|---|
| `flow status <note or project>` | the tree with each step's status |
| `flow index <project>` | rewrite `.session-flow-note/INDEX.md` (open and done jobs) |
| `flow goto <note or session id> [--desktop]` | bring that chat's tab to the front, or resume it in a new tab. With `--desktop` (or when no tab can be used) it prints `OPEN claude://code/continue?session=local_<id>` when the desktop app knows the chat; otherwise it exits 3 with the `claude --resume` command |
| `flow start <note> [--terminal \| --desktop]` | start a pending subtask by hand (the job tree pane's **Start chat**): only the next subtask of a waiting note, with no chat yet and no sibling running. Terminal: opens a tab. Otherwise it prints `STEP {json}` (folder, first message) and exits 3 |
| `flow tree --json [<root> ...] [--cwd <dir>]` | every job as JSON for the job tree pane: notes nested, each with a verdict (`running`, `waiting`, `token-limit`, `finished`, `deleted`, `pending`) and its sessions oldest first (earlier ones `handover`). Roots are `.session-flow-note` folders (globs allowed); with none, the `roots` setting, else the current folder's project. `--cwd <dir>` shows only the project `<dir>` belongs to: the git root (or `<dir>`), or, under a `project_folders` entry `P`, the subfolder `P/<name>` named `<P's name>/<name>` (or `P` itself, named `<P's name>`). No notes there gives an empty list. Bad notes are skipped. Each note also has `type` (its own, else its parent's), `code` (`A1`, `A1|2`), `title` (the chat name), `started` (YYYY-MM-DD) and, on a job's root, `hidden` |
| `flow hide <job note>` / `flow unhide <job note>` | the pane's **Remove section** and **Show section again**: hide a job from the job tree pane, or show it again. Only the pane changes; notes and chats are kept (the list is `.session-flow-note/.hidden`) |
| `flow config [<key> [<value> \| --unset]]` | show all settings, show one, set one, or reset one (`separation.enabled` style keys work) |
| `flow open-step <step id> [--session <id>]` | do a step the band shows (start or wake) with the terminal opener; the band's buttons call it. Exit 3 means it must be done by hand (the command is printed) |
| `flow apply-userconfig '<json>'` | write the plugin's install answers into `config.json`: the first time only answers that differ from the defaults, later only answers that changed, so hand edits stay |
| `flow doctor` | check Python, settings, the token limit (shown in K), the Stop hook, the opener, gitignored notes and the desktop app; prints a fix for each problem |
| `flow retire [<session id>]` | retire a session by hand (the user asked to delete a chat): it goes to the trash |
| `flow hook-title` | the SessionStart / UserPromptSubmit hook: names a chat that owns a note `feat[A1]: <job>`, `fix[A1|2]: <name>` … |
| `flow reap` | trash chats whose process has ended, and empty trash older than `trash_days` |
| `flow tokens <transcript.jsonl>` | a chat's context size |

`flow relay` keeps the note's session history: the old session id is added to the `handovers:` header field (oldest first) before the new session takes `session:`.

Finished chats are never retired. Relayed chats and chats the user asked to delete wait in `<config dir>/session-flow/trash/<date>/` for `trash_days` days. To bring one back, move its `.jsonl` file back to `<config dir>/projects/<its folder>/`. Actions are logged in `<config dir>/session-flow/flow.log`. The config dir is `$CLAUDE_CONFIG_DIR`, or `~/.claude` when that is not set.

## Settings

All settings live in `<config dir>/session-flow/config.json`; a missing file or key means the default, and a bad value falls back to the default. Change them with `flow config <key> <value>`, or with the plugin's install questions (`/config` in Claude Code): at each session start the plugin writes an answer into `config.json` only when it differs from the default (first time) or changed since last time, so a value set with `flow config` is kept until that answer changes. The questions cover `separation` (on/off and protected folders, comma-separated), `opener`, `trash_days` and `token_limit` (in thousands: 250 means 250K).

| Key | Default | Meaning |
|---|---|---|
| `token_limit` | `250` | context size, in thousands of tokens, at which a session hands off (`250` = 250K; `FLOW_TOKENS` overrides it for one run, also in thousands). A value of 10000 or more is read as raw tokens, so old configs keep working |
| `folder_limits` | `{}` | a different limit inside a folder, in thousands, e.g. `{"~/big-repo": 400}` |
| `note_root` | `"git"` | where notes live: `git` (the git root, else the folder), `folder` (the chat's folder), or one fixed folder for all notes |
| `separation` | `{"enabled": false, "protected": []}` | desktop-only folders: the folders listed under `protected` never get terminal tabs, only manual steps |
| `opener` | `"auto"` | `auto`, `iterm`, `terminal`, `tmux` or `print` (see above) |
| `iterm_profile` | `""` | iTerm2 profile for new tabs (empty: the default profile). Use a profile that does not start `claude` by itself |
| `launcher` | `""` | optional external opener script (`<script> open <folder> <prompt file> <session id> <parent id> <title>` prints a tab id; exit 3 means "manual step") |
| `auto_retire` | `false` | no longer used: finished chats are always kept (accepted so old configs stay valid) |
| `trash_days` | `7` | days a retired chat stays in the trash |
| `roots` | `[]` | `.session-flow-note` folders `tree --json` shows with no arguments (globs allowed) |
| `project_folders` | `[]` | parent folders whose direct subfolders are projects (for `tree --cwd`) |

Example for someone who keeps company work in the desktop app:

```json
{"separation": {"enabled": true, "protected": ["~/work/company"]},
 "project_folders": ["~/work/personal", "~/work/company"], "opener": "iterm"}
```

## Job tree pane

The plugin has a pane (`/flow-tree`) with every job of the project the chat is in, its subtasks nested, each with a verdict (it draws `flow tree --json --cwd <chat folder>`). Press a row for its actions: **Go to chat** (`flow goto`; in the desktop app the app's own chat opens), **Start chat** (only on the next subtask when none is running; `flow start`, or a new desktop chat with its first message filled in), and **Open note**. Each feature is a section `[A1] <feature> · YYYY-MM-DD` (its task code and start date) with its mother session and nested subtasks; jobs of other types (standalone fixes, improvements, docs …) have no section; rows show the chat name, prefix and code (`feat[A1|1]: …`, `fix[A1|2]: …`). Finished sections stay until the user presses **Remove section** (`flow hide`: the pane only, notes and chats are kept); the "removed" row lists them with **Show section again** (`flow unhide`). The install question *Job tree pane* sets it: `auto` (opens by itself in every chat session-flow starts or claims, right when it starts: on the first message `Run the session-flow skill. Your note: …`, or right after `flow new` / `flow claim`), `manual` (only with `/flow-tree`) or `off`.

The Stop hook and the title hooks (the session-flow plugin installs them; by hand, once per machine, in `<config dir>/settings.json`, with the real path to this skill's `scripts/flow.py`):

```json
"Stop": [{ "hooks": [{ "type": "command", "command": "python3 \"/path/to/session-flow/scripts/flow.py\" hook-stop", "timeout": 10 }] }],
"SessionStart": [{ "hooks": [{ "type": "command", "command": "python3 \"/path/to/session-flow/scripts/flow.py\" hook-title", "timeout": 10 }] }],
"UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "python3 \"/path/to/session-flow/scripts/flow.py\" hook-title", "timeout": 10 }] }]
```

`FLOW_DRY=1` prints actions without opening, waking or retiring sessions; `FLOW_MANUAL=1` acts as in the desktop app. `scripts/test_flow.sh` checks the order rules, settings, openers, the lock and `doctor` without opening any chats. Notes are written atomically under a lock (`.session-flow-note/.flow.lock`), so two flow commands never overwrite each other.

Platforms: macOS (terminal and desktop app), Linux and WSL (terminal with tmux or the print opener; Python 3.8+, no other tools needed). Native Windows works with manual steps only and is untested.

## Rules

- One session works at a time. Never run subtasks in parallel, unless the user explicitly asks for a parallel workflow.
- A parent never finishes while a subtask is open; flow.py refuses.
- Never delete, archive or retire a session in any other way.
- Stop and ask the user before: deleting data, secrets or accounts, paid services, merging to the main branch, deploying.
