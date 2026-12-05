# session-flow reference

Read a part of this only when the task needs it. The core steps are in `SKILL.md`. `flow` means `python3 <this skill's folder>/scripts/flow.py`.

## Codes and names

Every job root gets a task code in its project, in start order: `A1` … `A9`, then `B1` … (kept in the root's `code:` header). A subtask's code adds its position: subtask 2.1 of `A1` is `A1.2.1`. Subtasks nest at most 3 levels below a job (`A1.1`, `A1.1.1`, `A1.1.1.1`; a fourth level such as `A1.1.1.1.1` is refused): `flow add` on a third-level note stops with a message, and the job tree pane draws no deeper. Notes from before 1.17.0 named codes with bars (`A1|2|1`); codes are worked out from the folders, so they show with dots too. Chats are named `feat[A1]: <job>`, `feat[A1.1]: <subtask>`, `fix[A1.2]: <fix>`; terminal tabs open with `claude --name`, and the `hook-title` hook (SessionStart and UserPromptSubmit) names any chat that owns a note. Notes are local: in a git repo, `flow new` adds `.session-flow-note/` to `.gitignore`.

## A fix or improvement on an existing session

A fix or improvement is a child of the **exact note** (session) that needs it, whether that note is still running or already done:

1. Find the note: `<project>/.session-flow-note/INDEX.md` or `flow status <project>` lists them; for a known chat, it is the note whose `session:` (or `handovers:`) holds that chat's id. Pick the deepest note that owns the broken or weak part, not its feature root.
2. `flow add "<note>" "<name>" --type fix|improve|... --task "<what is wrong or to improve, where, and when it is done>"`. A done note takes any type but `feature`.
3. `flow split "<note>"`. The child starts in a new session.
   - **Running note:** it waits, as for any subtask; when the child is done, flow.py rolls it up (or a roll-up chat does, with `split --rollup model`).
   - **Done note:** it stays `done` (`STARTED:`): nothing reopens, and its feature and ancestors are untouched. When the child finishes, its Result goes into that note's **Children's results** (`ROLLED UP … stays done`), the next pending fix or improvement on it starts, and the finished chat is never woken. This works from any chat.

## Model router

flow.py **suggests** a model and effort for every note, and the user picks. `flow new` and `flow add` store the suggestion in the `suggested:` header (`sonnet/low (docs, M)`) and print it on stderr (stdout stays the path). A pick goes in `model:` and `effort:` and wins; `flow split`, `flow finish` (the next subtask) and `flow relay` open the chat with `claude --model <m> --effort <e>` and print `MODEL <note>: Sonnet 5.5 · low (suggested|picked)`. In the desktop app no link can carry the model: the manual step and the band say which one to pick in the model menu. A model roll-up chat uses `rollup_model` / `rollup_effort`.

Size: `S` (a rename, a typo, a few lines), `M` (one feature part, a few files, tests), `L` (design, several modules, an unclear cause, security). flow.py guesses it from the work the Task asks for, not its length: hard-work words (debug, security, migrate, root cause …) or 4+ numbered parts `(1) (2) (3) (4)` make `L`, small-work words make `S`; paths, file names and references to a written design (`Design: docs/x.md`, "the design doc") are ignored. A Task of a building type (feature, fix, improve, enhance, refactor, perf) is never `S` for being short. A building Task of size `M` that is **specified** (it names files and says "done when", as `flow add` Tasks do) is suggested Sonnet · medium (`feat, M, specified`): the planning was done by the chat that wrote it; a vague one stays on Opus. `--size S|M|L` sets the size. Size picks a model for one chat; it is no reason to split: even `L` is one subtask when it fits in one session.

| Type | S | M | L |
|---|---|---|---|
| feat, enhance, improve, fix, refactor, perf, other | Sonnet · medium | Opus · medium | Opus · medium |
| docs, style, chore | Haiku · medium | Sonnet · low | Sonnet · medium |
| test, ci, build | Sonnet · low | Sonnet · medium | Opus · medium |
| revert | Haiku · low | Sonnet · low | Sonnet · medium |
| a building type whose Task says design, architecture or audit | Opus · medium | Opus · medium | Opus · medium |

Opus is always suggested at medium effort; high and above are only ever the user's pick. Pick with `flow add … --model opus --effort high`, `flow model <note> sonnet low`, an effort alone (`flow model <note> high`), or back to the suggestion with `flow model <note> suggested`; the band (on a start step) and the job tree pane (on any note not done) have **Opus · Sonnet · Haiku · Effort** buttons that run the same command. A pick on a note whose chat is already open applies to its next chat (a relay). Setting `router: false`: no suggestions, chats start on Claude Code's default model unless picked.

## Terminal and desktop app

flow.py works out by itself where the chat runs:

- **Terminal** (the chat runs in the `claude` CLI): flow.py opens the next session in a new terminal tab (a roll-up chat with `--model` and `--effort` from `rollup_model` / `rollup_effort`), and leaves a finished chat open and kept (`KEPT:`): the user types `/exit` when they like, and the chat stays in `claude --resume`. Only `flow relay` and `flow retire` (the user asked to delete a chat) type `/exit` into the tab, close it and move the chat to the trash.
- **Openers** (setting `opener`): `iterm` (iTerm2, macOS), `terminal` (Terminal.app, macOS; a new window), `tmux` (a new tmux window), `print` (no automation: flow.py prints the exact `cd … && claude …` command as a MANUAL STEP). `auto` (the default) picks tmux when the chat runs inside tmux, else iTerm2 or Terminal.app when it runs in one of them, else iTerm2 if installed, else Terminal.app on macOS, else `print` (Linux and WSL without tmux, native Windows). A tab is remembered in the note's `iterm` field: a bare id is iTerm2, `terminal:<tty>` is Terminal.app, `tmux:<pane>` is tmux; an older band wake step uses the parent's own kind of tab whatever the opener is now.
- **Desktop app, a desktop-only folder, or the `print` opener**: flow.py prints a **MANUAL STEP** instead: start a new chat in a folder and send a given first message (for a roll-up chat it also names the model and effort to pick). Show the user that step word for word, as the last lines of your reply. flow.py also saves the step in `<config dir>/session-flow/pending/<session id>.json`; the session-flow band above the prompt (part of the session-flow plugin) turns it into a button: **Start next session** opens a new chat with its first message filled in.
- **Desktop sidebar**: a plugin can't make sidebar sections, nest chats or move them, and flow.py never writes the desktop app's own storage. So when a child chat in the desktop app claims a note (`flow claim`), flow.py leaves one **sidebar step** in its pending file, once per note: *In the sidebar, nest this chat under "<parent's chat name>"* (the feature's dated section is shown only in the job tree pane, not in this step). A job's own root (a feature's mother session, a standalone fix or improvement) gets none. The band shows it with **Copy name** and **Done**. Nothing to do for it in the chat; don't repeat it in your reply.
- **Desktop-only folders** (setting `separation`, off by default): folders listed under `protected` never get terminal tabs, only manual steps, whatever the reason (for example work for another account, such as a company account in the desktop app). Never work around a guard or hook that keeps a folder out of the terminal.

## Commands

| Command | What it does |
|---|---|
| `flow claim <note>` | this chat takes the note; prints Task, Gist in, Handoff and Children's results |
| `flow write <note> <section> [text]` | write a section (text, or stdin): Result and Gist out are replaced, Work and Handoff added to |
| `flow model <note> [<model>] [<effort>]` | show or change what the note's next chat starts with: `opus`, `sonnet`, `haiku` or a full `claude-…` id, and `low` … `max`. `suggested` drops the pick; `--json` prints `{model, effort, how, text, suggested}` |
| `flow split <note> [--rollup auto\|model]` | the note waits; its first open subtask starts. `auto` (default): flow.py rolls the results up by itself (Result = one line per subtask). `model`: a fresh roll-up chat on the note |
| `flow status <note or project>` | the tree with each step's status |
| `flow index <project>` | rewrite `.session-flow-note/INDEX.md` (open and done jobs) |
| `flow goto <note or session id> [--desktop]` | bring that chat's tab to the front, or resume it in a new tab. With `--desktop` (or when no tab can be used) it prints `OPEN claude://code/continue?session=local_<id>` when the desktop app knows the chat; otherwise it exits 3 with the `claude --resume` command |
| `flow start <note> [--terminal \| --desktop]` | start a pending subtask by hand (the job tree pane's **Start chat**): only the next subtask of a waiting note, with no chat yet and no sibling running. Terminal: opens a tab. Otherwise it prints `STEP {json}` (folder, first message) and exits 3 |
| `flow tree --json [<root> ...] [--cwd <dir>]` | every job as JSON for the job tree pane: notes nested, each with a verdict (`running`, `waiting`, `token-limit`, `finished`, `deleted`, `pending`) and its sessions oldest first (earlier ones `handover`). Roots are `.session-flow-note` folders (globs allowed); with none, the `roots` setting, else the current folder's project. `--cwd <dir>` shows only the project `<dir>` belongs to: the git root (or `<dir>`), or, under a `project_folders` entry `P`, the subfolder `P/<name>` named `<P's name>/<name>` (or `P` itself, named `<P's name>`). No notes there gives an empty list. Bad notes are skipped. Each note also has `model` (`{model, effort, how: picked\|suggested\|"", suggested, why}`), `type` (its own, else its parent's), `code` (`A1`, `A1.2`), `title` (the chat name), `started` (YYYY-MM-DD) and, on a job's root, `hidden` |
| `flow hide <job note>` / `flow unhide <job note>` | the pane's **Remove section** and **Show section again**: hide a job from the job tree pane, or show it again. Only the pane changes; notes and chats are kept (the list is `.session-flow-note/.hidden`) |
| `flow config [<key> [<value> \| --unset]]` | show all settings, show one, set one, or reset one (`separation.enabled` style keys work) |
| `flow open-step <step id> [--session <id>]` | do a step the band shows (start or wake) with the terminal opener; the band's buttons call it. Exit 3 means it must be done by hand (the command is printed) |
| `flow apply-userconfig '<json>'` | write the plugin's install answers into `config.json`: the first time only answers that differ from the defaults, later only answers that changed, so hand edits stay |
| `flow doctor` | check Python, settings, the token limit (shown in K), the Stop hook, benAI mods session-flow covers (warns, with `claude plugin uninstall <name>@benai-mods`), the opener, gitignored notes and the desktop app; prints a fix for each problem |
| `flow retire [<session id>]` | retire a session by hand (the user asked to delete a chat): it goes to the trash |
| `flow hook-title` | the SessionStart / UserPromptSubmit hook: names a chat that owns a note `feat[A1]: <job>`, `fix[A1.2]: <name>` … |
| `flow reap` | trash chats whose process has ended, and empty trash older than `trash_days` |
| `flow tokens <transcript.jsonl>` | a chat's context size |

`flow relay` keeps the note's session history: the old session id is added to the `handovers:` header field (oldest first) before the new session takes `session:`.

Finished chats are never retired. Relayed chats and chats the user asked to delete wait in `<config dir>/session-flow/trash/<date>/` for `trash_days` days. To bring one back, move its `.jsonl` file back to `<config dir>/projects/<its folder>/`. Actions are logged in `<config dir>/session-flow/flow.log`. The config dir is `$CLAUDE_CONFIG_DIR`, or `~/.claude` when that is not set.

## Settings

All settings live in `<config dir>/session-flow/config.json`; a missing file or key means the default, and a bad value falls back to the default. Change them with `flow config <key> <value>`, or with the plugin's install questions (`/config` in Claude Code): at each session start the plugin writes an answer into `config.json` only when it differs from the default (first time) or changed since last time, so a value set with `flow config` is kept until that answer changes. The questions cover `separation` (on/off and protected folders, comma-separated), `opener`, `trash_days`, `token_limit` (in thousands: 150 means 150K), `cold_handoff` and `router`.

| Key | Default | Meaning |
|---|---|---|
| `token_limit` | `150` | context size, in thousands of tokens, at which a session hands off (`150` = 150K; `FLOW_TOKENS` overrides it for one run, also in thousands). A value of 10000 or more is read as raw tokens, so old configs keep working |
| `cold_handoff` | `100` | thousands: a chat this big whose prompt cache went cold (idle past its 5-minute or 1-hour TTL) gets its next prompt blocked once with a handoff offer; sending it again goes on, sending `handoff` relays with an automatic Handoff (no model call). `0` = off |
| `rollup_model` / `rollup_effort` | `sonnet` / `low` | model and effort of a roll-up chat (`split --rollup model`) |
| `router` | `true` | suggest a model and effort per note (see Model router); `false`: the default model unless picked |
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
| `modules` | `{"flow": true, "progress": true, "meter": true, "shape": false, "inventory": true, "replay": true, "reflect": false}` | band and pane modules on or off (`flow config modules.progress false`, or the pane's Settings tab); see Modules |
| `reflect` | `{"folder": ""}` | `reflect.folder`: where Save to folder writes rule notes (`""` = ask once, then stored here) |

Example for someone who keeps company work in the desktop app:

```json
{"separation": {"enabled": true, "protected": ["~/work/company"]},
 "project_folders": ["~/work/personal", "~/work/company"], "opener": "iterm"}
```

## Modules and the progress bar

The plugin's hooks are split into `hooks/core` (cross-OS helpers: `platform.ts`, `config.ts`, `state.ts`, `log.ts`; `palette.ts`, the one set of colours every view uses), `hooks/band/band.tsx` (the one `AbovePrompt` renderer: flow step, progress, context meter, offers) and `hooks/modules/*.tsx` (each exports `slot`, plus `start`/`turn`/`tool` where it needs them). `hooks/register.tsx` only calls them. Two engine rules shaped this: only one `on(...)` per event without a matcher, and `$` is followed only into functions that are declared or imported by name, so the order is written out in `register.tsx` and `band.tsx` instead of a run-time registry.

**flow** (`modules.flow`, default on): the pending-step band (start, wake, delete, sidebar) and the model picker. Off: the slot draws nothing; flow.py still prints each MANUAL STEP in the chat.

**inventory** (`modules.inventory`, default on): the chat details in the pane's Task tab. Off: they are hidden (the task and to-do list stay) and the `chat*` hooks return at once.

**progress** (`modules.progress`, default on): the bar. Sources, in order: `TodoWrite`/`TaskCreate`/`TaskUpdate` calls on the main chat; the `plan` tool (`mcp__session-flow__plan`, deferred: one line in the tool list behind ToolSearch, no system prompt section, no nudges in tool results); the subtasks of the note this chat works on (`flow tree --json`, read at start and after each turn while no plan is shown). State: plan file `<config dir>/session-flow/plan/<session id>.json`. Off: the tool is not registered, calls to it say so, nothing is drawn or written, and the tree is not read. Not shared with helper-desk or chat-inventory (no `mods-state`, no `switches.json`).

**meter** (`modules.meter`, default on): `142K / 150K · cache warm 38m` and a **Hand off** button at the limit or for a chat over `cold_handoff` that went cold. `flow meter` (JSON: tokens, last reply, cache TTL from the log, limit, cold size) feeds it; `flow handoff` (also `/handoff`) writes a no-model Handoff into the note (a chat with no note gets one via `flow new --type other`) and relays. While it is on, `cold_check` stays quiet unless the user types `handoff`: the band is the one cold offer; the Stop hook at the limit is unchanged. `/keepwarm` is manual, off by default (`$.model.fork` ping 45 s before the cache goes cold; max 2 h, 30 pings), cost on the band. `flow log <text>` appends to `flow.log`.

**shape** (`modules.shape`, default **off**; `/shape on|off`): a draft of 120+ words (no leading `/`, no `THE JOB` in it) gets **Shape** / **Not now** in the band; the slot reads the box with `$.prompt.read()` when it draws, and `prompt.edit`/`prompt.change` only redraw when the offer appears or goes. A model runs only on the press or `/shape <text>`: `$.model.complete` on `haiku`, a gap check (JSON, up to 3 questions, asked with `$.ui.ask`) then the 4-part brief (THE JOB, THE WHY, THE GUARDRAILS, DONE MEANS), which replaces the draft (`$.prompt.fill` replace). Failures leave the draft and go to `flow.log` (`shape: …`).

**reflect** (`modules.reflect`, default **off**; `/reflect on|off`): the one `prompt.submit` in `register.tsx` passes the person's own prompt (origin `composer` or `bridge`) to `reflect.submit`. A word filter (no, don't, never, instead, wrong, avoid …; not a slash command, ≤ 1500 characters) picks corrections; each gets **one** background `$.model.complete` on `haiku` with the last assistant reply, answering a rule and slug as JSON or `NONE` (no `model.classify` call). A new prompt drops an unanswered offer and any older draft. The band (offers slot, hidden while working) shows **Save this as a rule?** with **Save to CLAUDE.md** (adds `- <rule> (added <date>)` under `## Rules from corrections` in `<config dir>/CLAUDE.md`, keeping every line, refusing a write that would lose one, no duplicates), **Save to folder** (`<slug>.md` with front matter in `reflect.folder`; unset: asks once with `$.ui.ask`, then `flow config reflect.folder <answer>`) and **Skip**; after a save, a ✓ line with **Open** for 8 s. `/reflect <text>` drafts a rule from that text. Events go to `flow.log` (`reflect: …`). Ported from benAI reflect 0.2.0: no Sonnet, no classify, no `switches.json`, no `mods-logs`, no `$.store`, the "ship" word rewrite dropped.

**replay** (`modules.replay`, default on; `hooks/modules/replay.tsx`, from Anthropic's replay-theater 0.2.0, Apache-2.0, notice in the header and `NOTICE`): `tool.call` records `Edit`/`Write`/`MultiEdit` before the call runs (a `Write` reads the old file first; any agent), the main chat's `turn.complete` makes them the replay (`$.state` key `replay`, ≤ 100 steps, ≤ 200 diff lines each) and sets `replayOffer`; a main turn without edits clears the offer. Band slot 4: `▶ Replay: N edits` **Replay** / **Not now**, not while working. Pane tab **Replay**: one step, step strip (`rp:<n>`), `rp-prev`/`rp-next`; `/replay` and `/flow replay` open it. Off: nothing recorded, no offer, no tab.

## The pane (Task, All jobs, Replay, Settings)

The plugin has a pane, Session flow (`/flow`, alias `/flow-tree`), with four tabs. **Settings** (`hooks/pane/settings.tsx`, `/flow settings`): On/Off per module (`set:mod:<name>`), token limit ◀ ▶ over 100–1000K (`set:limit-up|down`), router (`set:router`), opener cycle (`set:opener`); each press runs `flow config <key> <value>` then reads `config.json` again; other chats re-read it on each main `turn.complete`. No `switches.json`, no scan of other plugins. **Task** (the default tab, `/flow task`; `/flow chat` is an alias) shows only the job this chat belongs to (the root whose tree holds a note with this chat's id; a subtask chat shows the job it is under): its name and status, chat name and progress, this chat's to-do list under this chat's row (fold: `sec-todo`; done steps struck), its subtasks as in All jobs, then the chat details folded: subagents, connectors, context files, skills and `/cost`. **Replay** steps through the last turn's file edits (see Modules). **All jobs** (`/flow jobs`) lists every job of the project the chat is in, its subtasks nested, each with a verdict (it draws `flow tree --json --cwd <chat folder>`). Press a row for its actions: **Go to chat** (`flow goto`; in the desktop app the app's own chat opens), **Start chat** (only on the next subtask when none is running; `flow start`, or a new desktop chat with its first message filled in), **Open note**, and on a note that is not done its model with **Opus · Sonnet · Haiku · Effort** (and **Suggested** after a pick; `flow model`). Each feature is a section `[A1] <feature> · YYYY-MM-DD` (its task code and start date) with its mother session and nested subtasks; jobs of other types (standalone fixes, improvements, docs …) have no section; rows show the chat name, prefix and code (`feat[A1.1]: …`, `fix[A1.2]: …`). Finished sections stay until the user presses **Remove section** (`flow hide`: the pane only, notes and chats are kept); the "removed" row lists them with **Show section again** (`flow unhide`). The install question *Job tree pane* sets it: `auto` (opens by itself in every chat session-flow starts or claims, right when it starts: on the first message `Run the session-flow skill. Your note: …`, or right after `flow new` / `flow claim`), `manual` (only with `/flow`) or `off`.

The Stop hook and the title hooks (the session-flow plugin installs them; by hand, once per machine, in `<config dir>/settings.json`, with the real path to this skill's `scripts/flow.py`):

```json
"Stop": [{ "hooks": [{ "type": "command", "command": "python3 \"/path/to/session-flow/scripts/flow.py\" hook-stop", "timeout": 10 }] }],
"SessionStart": [{ "hooks": [{ "type": "command", "command": "python3 \"/path/to/session-flow/scripts/flow.py\" hook-title", "timeout": 10 }] }],
"UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "python3 \"/path/to/session-flow/scripts/flow.py\" hook-title", "timeout": 10 }] }]
```

`FLOW_DRY=1` prints actions without opening, waking or retiring sessions; `FLOW_MANUAL=1` acts as in the desktop app. `scripts/test_flow.sh` checks the order rules, settings, openers, the lock and `doctor` without opening any chats. Notes are written atomically under a lock (`.session-flow-note/.flow.lock`), so two flow commands never overwrite each other.

Platforms: macOS (terminal and desktop app), Linux and WSL (terminal with tmux or the print opener; Python 3.8+, no other tools needed). Native Windows works with manual steps only and is untested.

