# session-flow

A Claude Code plugin that runs every job the same way: one job per chat, one step at a time, one note per job.

- Each job gets a note: `<project>/.session-flow-note/<job>/NOTE.md`.
- A job that needs several steps splits into subtasks. Each subtask runs in its own new chat, one after another, never in parallel.
- A parent chat waits until its subtasks are done. Then `flow.py` rolls their results up into its note by itself, with no model call and without waking the parent's (big) chat; only when joining needs real work does a fresh, small roll-up chat do it. In the end, the root note holds the whole job.
- When a chat gets long (150K tokens by default), it writes a handoff and a fresh chat takes over the same note. A big chat that has gone cold (its prompt cache expired) is offered a handoff before your next message re-writes it all.
- Every job has a type, like a Git commit (feature, fix, improvement, enhancement, refactor, docs, test, perf, style, build, ci, chore, revert or other), and a task code in its project (A1, A2, … A9, B1 …). Its chats are named with both: `feat[A1]: <job>`, its first subtask `feat[A1.1]: <name>`, a fix on subtask 2 `fix[A1.2.1]: <name>`, so you can tell at a glance which chat is which.
- Each job and subtask gets a **suggested model and effort** from its type and size (a small docs step: Haiku; tests and a well specified feature part: Sonnet; a vague or hard feature part, or a design step: Opus at medium effort). You see it before the chat starts and can pick another; the new chat starts with your pick, else the suggestion. It never picks by itself.
- Finished chats are kept, so you can resume any of them later. Only you remove them.

It works in the terminal (`claude` CLI) and in the Claude desktop app.

## Install

### With the plugin (recommended)

In Claude Code:

```
/plugin marketplace add mashrurFahim/customize-claude
/plugin install session-flow@customize-claude
```

Answer the install questions (all have defaults; see [Settings](#settings)), then start a new chat. The plugin brings:

- the **session-flow skill** and its script, `flow.py`;
- the **Stop hook** that hands a long chat off to a fresh one, and the **title hooks** that name each chat `feat[A1]: <name>` (type and task code);
- the **band** above the prompt, with a button for any step the plugin can't do by itself;
- the **Session flow pane** (`/flow`), with four tabs: **Task** (only the job this chat belongs to: its name, status, subtasks, and this chat's to-do list under this chat's row; below, folded chat details: subagents, connectors, files, skills, cost), **All jobs** (every job of the project), **Replay** (the last turn's file edits, one diff at a time) and **Settings** (module switches, token limit, router, opener). In a narrow pane the tabs read Task, Jobs, Replay, Set.

It needs Claude Code 2.1.287 or later and `python3` 3.8+, and nothing else: no other plugin, no build step, no network calls. Installing it brings only its own folder. If you used the benAI mods (helper-desk, chat-inventory, handoff, cache-clock, brain-dump, reflect, replay-theater, mods), uninstall them: session-flow covers them, and with both you get two bars and two panes (`flow doctor` lists the commands).

Check the setup:

```bash
python3 ~/.claude/plugins/cache/customize-claude/session-flow/*/skills/session-flow/scripts/flow.py doctor
```

(Or ask Claude: "run flow doctor".) Each problem comes with the fix.

### By hand (skill only)

No band and no pane, but the notes, subtasks, handoffs and terminal tabs all work.

1. Copy the skill into your skills folder:
   ```bash
   git clone https://github.com/mashrurFahim/customize-claude
   cp -R customize-claude/plugins/session-flow/skills/session-flow ~/.claude/skills/
   ```
2. Add the Stop hook and the title hooks to `~/.claude/settings.json` (merge them into any `hooks` you already have):
   ```json
   {
     "hooks": {
       "Stop": [{ "hooks": [{ "type": "command",
         "command": "python3 \"$HOME/.claude/skills/session-flow/scripts/flow.py\" hook-stop",
         "timeout": 10 }] }],
       "SessionStart": [{ "hooks": [{ "type": "command",
         "command": "python3 \"$HOME/.claude/skills/session-flow/scripts/flow.py\" hook-title",
         "timeout": 10 }] }],
       "UserPromptSubmit": [{ "hooks": [{ "type": "command",
         "command": "python3 \"$HOME/.claude/skills/session-flow/scripts/flow.py\" hook-title",
         "timeout": 10 }] }]
     }
   }
   ```
3. Start a new chat and run `python3 ~/.claude/skills/session-flow/scripts/flow.py doctor`.

Install only one of the two. If both are installed, `flow doctor` warns that the Stop hook runs twice.

### Needs

- Python 3.8 or newer (`python3`). Nothing else to install.
- git is optional: in a git repo, notes live at the repo root, and `.session-flow-note/` is added to `.gitignore`, since notes are local to your machine.
- The notes folder is hidden (`.session-flow-note/`, like `.git`), and its `INDEX.md` starts with the project's name (`# Session flow: my-app`). A folder from before 1.1.0 named `session-flow-note/` is renamed by itself the first time flow.py touches it, along with its `.gitignore` line; old note paths keep working.

## Your first job

1. Open Claude Code in a project folder and say what you want, for example:
   > Start a new job: add a dark mode to the settings page. Use session-flow.

   Claude asks what type of work it is (feature, fix, improvement, enhancement, or another Git type), then creates the note `.session-flow-note/add-dark-mode/NOTE.md` and works on it, in a chat named `feat[A1]: Add dark mode` (`A1`: the project's first job).
2. Only if a part is too big for one chat (it would pass the token limit), Claude splits the job; parts that fit are done in this chat as to-do items. Subtasks nest at most 3 levels deep (`A1.1`, `A1.1.1`, `A1.1.1.1`). When it splits, it adds subtasks (`1-theme-tokens`, `2-settings-toggle`, …), and this chat waits. The first subtask opens in a new chat by itself (a new terminal tab), or, in the desktop app, the band shows **Start next session**.
3. Each subtask chat does its part, writes its **Result** in its note and finishes. The next subtask starts. When the last one finishes, flow.py rolls the results up into the parent's note and the parent is done too (if Claude split with `--rollup model`, a fresh roll-up chat joins them instead).
4. When a chat is done, it tells you so. In the terminal, type `/exit` to close it when you like; the chat is kept, and `claude --resume` finds it later.
5. Read the root note: its Result sums up the whole job.

Each subtask shows its model before it runs, for example `Suggested: Sonnet 5.5 · low (docs, M)`. To change it, say "run the docs step on Haiku", press **Opus · Sonnet · Haiku · Effort** on the band or in the pane's Task or All jobs tab, or run `flow.py model <note> opus high`. In the terminal the chat starts with `claude --model … --effort …`; in the desktop app the band tells you which model to pick in the new chat's model menu.

Other things to say: "split this up", "add a fix for …" or "improve …" (becomes a subtask of the exact chat that needs it), "we're done" or "wrap up" (finish). Or type `/session-flow`.

Fixes and improvements can go on any chat, also one that is already finished. On a finished chat the fix runs in its own chat, its Result lands in that chat's note, and the finished chat and its feature stay done: nothing is reopened or woken.

What's in a note:

| Section | Written by |
|---|---|
| Task | whoever created the note: what to do, and when it is done |
| Gist in | flow.py: what the step before left for this one |
| Work | this chat: a short log of what it did and decided |
| Result | this chat, before finishing: what was delivered and where |
| Gist out | this chat: what the next step needs |
| Children's results | flow.py: each subtask's Result as it finishes |
| Handoff | this chat, only at the token limit |

The rules are fixed and `flow.py` enforces them: a parent never finishes while a subtask is open, a chat can't finish without a Result, and only one subtask runs at a time.

## Terminal

New chats open in a new tab or window. The **Terminal opener** setting picks how:

| Opener | Where | What happens |
|---|---|---|
| `auto` (default) | any | tmux if the chat runs inside tmux; else iTerm2 or Terminal.app if it runs in one of them; else iTerm2 if installed; else Terminal.app on macOS; else `print` |
| `iterm` | macOS | a new iTerm2 tab |
| `terminal` | macOS | a new Terminal.app window |
| `tmux` | macOS, Linux, WSL | a new tmux window |
| `print` | anywhere | nothing opens; flow.py prints the exact `cd … && claude …` command for you to run |

By OS:

- **macOS**: everything works (iTerm2, Terminal.app, tmux). The first time, macOS may ask to let your terminal control iTerm2 or Terminal: allow it.
- **Linux and WSL**: run Claude inside tmux for automatic tabs; without tmux you get printed commands.
- **Native Windows**: printed commands only. Untested.

A waiting parent is woken by typing into its own tab, or, if that tab is gone, it is resumed in a new tab.

## Desktop app

The desktop app can't be driven from a script, so flow.py saves each step it can't do and prints it as a **MANUAL STEP**. With the plugin, the band above the prompt turns that into a button:

- **Start next session**: opens a new chat in the right folder, with its first message filled in. Press Return to send it.
- **Wake parent**: sent to the parent chat right away. A button and **Copy message** show up only if that fails.
- **Sidebar step**: a plugin can't nest chats in the desktop app, so when a child chat (a subtask, fix or improvement) takes on a note there, the band shows the one step to do by hand, with **Copy name** (the parent's chat name) and **Done** (hides it for good): *In the sidebar, nest this chat under "feat[A1]: Dark mode".* The feature's dated section is shown in the job tree pane only. A job's own root chat (a feature's mother session, or a standalone fix or improvement) gets no step; make a sidebar section yourself if you want one.

  The chat names already carry their prefix, so the sidebar reads well before you do these steps. The plugin never writes the desktop app's own storage. The job tree pane always shows the full layout.

Without the plugin (skill by hand), do the printed step yourself.

## The Session flow pane

`/flow` (or `/flow-tree`) opens the pane; `/flow task`, `/flow jobs`, `/flow replay` or `/flow settings` opens it on that tab (`/flow chat` still works and opens Task). **Hide** (top right) closes it and keeps it from opening by itself in this chat until you type `/flow`. The tab you were on and the folded sections are kept per chat.

### Task tab

Opens first. Only the job this chat belongs to; a subtask chat shows the job it is under. Other jobs are in the All jobs tab.

- The job's name, with its status on the right (running, waiting on N, finished …), its chat name and start date, and its progress bar.
- **To-do**: this chat's to-do list (the `plan` tool, `TodoWrite` or `TaskCreate`/`TaskUpdate`), right under this chat's row: under the job for the job's own chat, under its subtask row for a subtask chat. Done steps are struck through with ✓, the current step is bold with ●. Press **To-do** to fold it.
- **Subtasks**: the job's subtasks, nested, this chat marked `◂ you`. Rows act as in All jobs (press one for Go to chat, Start chat, Open note, Model).
- **Chat details**, folded until you press a section: what this chat used (see below).

A chat that is not part of a job says so and still shows its to-do list.

### All jobs tab

Every job of the project this chat is in: subtasks nested, each with a status (running, waiting, token limit, finished, deleted, pending), handoffs, and a progress bar. Press a row for:

- **Go to chat**: brings that chat's terminal tab to the front, or resumes it in a new tab. In the desktop app, the app opens that chat. If no tab can be opened, the `claude --resume` command is copied.
- **Start chat**: only on the next subtask of a waiting job, when no other subtask is running. Opens it in a new tab, or a new desktop chat with its first message filled in.
- **Open note**.
- **Model** (a note not done yet): its suggested or picked model and effort, with **Opus**, **Sonnet**, **Haiku**, **Effort** and, after a pick, **Suggested** (back to the router's suggestion).

Each feature has its own section, named `[A1] <feature> · YYYY-MM-DD` (its task code and the day it started), with its mother session (`feat[A1]: <feature>`) and its subtasks, fixes and improvements nested below (`feat[A1.1]: …`, `fix[A1.1.1]: …`). A job of another type (a standalone fix, improvement, docs …) is listed under the project with no section. Every row shows its chat name: prefix and task code. Finished sections stay. Press a section's header for **Remove section** (on a standalone fix or improvement: **Remove from pane**): it only hides it from the pane, and its notes and chats are kept. The **N removed from the pane** row lists them again, each with **Show section again**. (`flow hide <job note>` / `flow unhide <job note>` do the same from a terminal; the list is `.session-flow-note/.hidden`.)

The **Job tree pane** setting: `auto` opens it by itself in every chat session-flow starts or claims (a new job's root, each subtask, fix or improvement, a relay successor, a woken parent), right when the chat starts: on the session-flow first message, or right after `flow new` / `flow claim`. In a terminal narrower than 144 columns a pane that opens on its own waits; a toast then says to type `/flow`. `manual` opens it only with `/flow`, `off` never (`/flow` then shows the Task tab with only the to-do list and chat details).

### Chat details (in the Task tab)

What this chat used and what runs for it, each in a section folded until you press its header:

- **Header**: the chat's cost in dollars, as `/cost` counts it, and the tokens its subagents used.
- **Helpers**: one line per subagent: ● while it works with its current step (`Reading pane.tsx`), ✓ or ✗ when done; its model, effort, tokens and time.
- **Connectors**: each MCP server and CLI tool in Bash (`gh`, `vercel`, `gws`, `firecrawl` …) with a letter badge and its call count. Press a name for its calls, newest first.
- **Context files**: CLAUDE.md and memory files loaded at start (marked `auto`) and files read, in a 10-row window with **Up** and **Down**.
- **Skills**: each skill used (the `Skill` tool, a `SKILL.md` read, or a typed `/skill`), with its uses; skills loaded with the chat are marked `always loaded`.

It needs no other plugin: it replaces the benAI `chat-inventory` pane and `helper-desk`'s subagent cards. With those installed too you would see the same lists twice; uninstall them.

### Replay tab

The file edits Claude made in the last turn that edited files (`Edit`, `Write`, each edit of a `MultiEdit`, a subagent's too), one at a time: `step 2 of 5`, a strip of numbered steps (press one to jump), the file, the tool (`rewrite`, `new file`, `edit 1 of 2` …), `+3 -1`, and the diff in green and red, 12 lines at most with one line of context around each change. **◀ Prev** and **Next ▶** move through them. After a turn with edits the band offers it: `▶ Replay: 5 edits` with **Replay** (opens this tab) and **Not now**; the offer goes after the next turn without edits. `/replay` opens the tab too. Recording only watches: it never blocks, changes or delays an edit. Switch it off with `flow.py config modules.replay false` (no recording, no offer, no tab).

It replaces the `replay-theater` mod (no need to install it; with both you'd get two offers). The code is Anthropic's Apache-2.0 sample, changed; see `NOTICE`.

## Progress bar and modules

A bar above the prompt shows how far the chat's work is: `Tasks 2/4 · 50%` with the step in progress under it (`Now: …`). It is fed by, in this order:

1. the model's own to-do list (`TodoWrite`, `TaskCreate`, `TaskUpdate` on the main chat; a subagent's list stays out);
2. the optional `plan` tool (`mcp__session-flow__plan`): a one-line tool the model finds through ToolSearch. There is no system prompt section and no reminder in any tool result, so it costs nothing until used;
3. with no plan, this chat's note: its **subtasks** (done / all), read from `flow tree --json`.

A finished step toasts; a finished plan stays at 100% for 20 s; **✕** hides the bar until the plan changes. The plan is saved per chat in `<config dir>/session-flow/plan/<session id>.json`, so a resumed chat carries on. The bar needs nothing from helper-desk: with helper-desk uninstalled or disabled it works the same (with both installed you get two bars; turn one off).

### Context meter and Hand off

One line under the progress bar: `142K / 150K · cache warm 38m`. The cache timer (5 minutes or 1 hour) is read from the chat's log by `flow.py meter`, so nothing else has to be installed (the cache-clock and handoff mods are not needed).

- **Hand off** shows at the token limit, or when a chat over `cold_handoff` (100K) has gone cold (a message now would re-write all of it). It runs `flow.py handoff`: a Handoff section goes into the chat's note (a chat with no note gets one first), then the normal relay opens a fresh chat. No model call, no second handoff file. `/handoff` does the same from the prompt.
- One offer, not two: while the meter is on, the prompt hook no longer blocks a cold chat's message; the band's button is the offer (typing `handoff` still works). The Stop hook at the limit is unchanged: it asks the model for a richer Handoff and relays.
- `/keepwarm` (manual, off by default): a small background ping about 45 s before the cache goes cold, with its cost on the band. It stops after 2 hours, 30 pings, 3 failures in a row, or at your next message. `/keepwarm off` stops it.
- Switch off: `flow.py config modules.meter false`. Events go to `session-flow/flow.log`.

### Shape a long prompt (off by default)

Turn it on with `/shape on` (or `flow.py config modules.shape true`). While the prompt box holds 120+ words (not a slash command, not already a brief), the band offers **Shape** (and **Not now**). Nothing calls a model until you press it. Then, on Haiku 5.5: one small read for real gaps or conflicts (up to 3 questions in the question dialog; dismiss one to skip it), and the brief in 4 parts: THE JOB, THE WHY, THE GUARDRAILS, DONE MEANS. The brief replaces your draft in the box; read it, then press Enter. A failed call leaves your draft as it was and says why. `/shape <text>` shapes that text the same way; `/shape off` turns it off. It replaces the brain-dump mod (no need to install it).

### Save corrections as rules (off by default)

Turn it on with `/reflect on` (or `flow.py config modules.reflect true`). When a prompt reads like a correction ("no", "don't", "never", "instead", "too long" …), one background call on Haiku 5.5 drafts a general rule from it and the last reply, or decides there is no lasting lesson. After the turn the band asks **Save this as a rule?** with **Save to CLAUDE.md** (adds it under `## Rules from corrections` in your global CLAUDE.md, keeping every other line), **Save to folder** (a note file in `reflect.folder`; with none set it asks once and remembers: `flow.py config reflect.folder ~/notes/rules`) and **Skip**. A prompt without those words costs nothing. `/reflect <text>` drafts a rule from that text; `/reflect off` turns it off. It replaces the benAI reflect mod (no need to install it).

Everything above the prompt is one band: the flow step (next session, wake, sidebar step, model pick) first, the progress bar under it, then the context meter, then offers (Reflect, Shape, Replay). Switch a module off in the pane's Settings tab, or in `config.json`: `flow.py config modules.progress false` (default `true`).

Layout: `hooks/register.tsx` wires; `hooks/core/` (platform, config, state, log) holds the cross-OS helpers; `hooks/band/` draws the one band; `hooks/modules/` has one file per module (`flow.tsx`, `progress.tsx`, `meter.tsx`, `shape.tsx`, `replay.tsx`, `reflect.tsx`), each with its own `*.test.tsx`; `hooks/pane/` draws the pane's tabs (`jobs.tsx`, `chat.tsx`, `settings.tsx`; Replay's is in its module). All colours come from one palette, `hooks/core/palette.ts` (accent for the plugin's own marks, blue for links and a cold cache, green for done and added lines, red for failures and removed lines). `claude plugin test plugins/session-flow` runs them (81 checks).

### Settings tab

One **On**/**Off** per module of this plugin: Flow steps, Progress bar, Context meter, Shape offer, Reflect, Replay and Chat details (`modules.<name>`). Under them: **Token limit** with ◀ ▶ (100K, 150K, 200K, 250K, 300K, 400K, 500K, 750K, 1000K), **Model router** On/Off, and **Opener** with **Next** (auto → iterm → terminal → tmux → print). Each press runs `flow.py config` and the change shows at once; other open chats pick it up after their next turn. A line under the rows says what was saved, or why it could not be. A folder limit (`folder_limits`) or `FLOW_TOKENS` still wins over the token limit. Other plugins are turned on and off with Claude Code's `/plugin`, not here. It replaces the benAI `mods` switchboard (no `switches.json`).

Switching off Chat details hides them in the Task tab and stops counting (the task and to-do list stay); switching off Replay hides its tab and offer; switching off Flow steps keeps the band's start, wake and model-pick steps out of the band (flow.py still prints each MANUAL STEP in the chat).

## Settings

All settings live in one file: `~/.claude/session-flow/config.json` (or `$CLAUDE_CONFIG_DIR/session-flow/config.json`). A missing file or key means the default.

**Plugin install questions** (change them later with `/config`). At each chat start, the plugin writes an answer into `config.json` only when it differs from the default (the first time) or when you changed it since, so values you set by hand are kept.

| Question | Key | Default |
|---|---|---|
| Desktop-only folders (never open terminal tabs) | `separation.enabled` | off |
| Desktop-only folder list (comma-separated) | `separation.protected` | none |
| Terminal opener | `opener` | `auto` |
| Trash days | `trash_days` | `7` |
| Token limit (thousands) | `token_limit` | `150` (150K tokens) |
| Cold-chat handoff (thousands) | `cold_handoff` | `100` (0 = off) |
| Model router | `router` | on |
| Job tree pane | (plugin only) | `auto` |

**All keys in `config.json`.** Show them with `flow.py config`, set one with `flow.py config <key> <value>`, reset one with `flow.py config <key> --unset`.

| Key | Default | Meaning |
|---|---|---|
| `token_limit` | `150` | context size, in thousands of tokens, at which a chat hands off (`150` = 150K). A value of 10000 or more is read as raw tokens, so old configs keep working |
| `cold_handoff` | `100` | thousands: a chat this big whose prompt cache went cold gets its next message blocked once, with a handoff offer. Send it again to go on, or send `handoff` to move to a fresh chat (no model call). `0` = off |
| `rollup_model` / `rollup_effort` | `sonnet` / `low` | model and effort of a roll-up chat |
| `router` | `true` | suggest a model and effort per job and subtask (`false`: the default model unless you pick one) |
| `folder_limits` | `{}` | a different limit in a folder, in thousands, e.g. `{"~/big-repo": 400}` |
| `note_root` | `"git"` | where notes live: `git` (repo root, else the folder), `folder` (the chat's folder), or one fixed folder for all notes |
| `separation` | `{"enabled": false, "protected": []}` | desktop-only folders: the folders listed under `protected` never get terminal tabs, only manual steps |
| `opener` | `"auto"` | `auto`, `iterm`, `terminal`, `tmux` or `print` |
| `iterm_profile` | `""` | iTerm2 profile for new tabs (empty: default). Use one that doesn't start `claude` by itself |
| `launcher` | `""` | your own opener script (advanced; see reference.md) |
| `auto_retire` | `false` | no longer used: finished chats are always kept (accepted so old configs stay valid) |
| `trash_days` | `7` | days a chat stays in the trash |
| `roots` | `[]` | note folders `flow tree --json` shows by default (globs allowed) |
| `project_folders` | `[]` | parent folders whose subfolders are each a project (for the job tree pane) |
| `modules` | `{"flow": true, "progress": true, "meter": true, "shape": false, "inventory": true, "replay": true, "reflect": false}` | modules on or off, e.g. `{"progress": false}` hides the progress bar, `{"meter": false}` the context meter, `{"shape": true}` turns on the Shape offer, `{"replay": false}` turns off Replay, `{"reflect": true}` turns on the save-a-rule offer, `{"inventory": false}` hides the chat details in the Task tab, `{"flow": false}` keeps flow steps out of the band (flow.py still prints them in the chat). The pane's Settings tab switches them too |
| `reflect` | `{"folder": ""}` | where Reflect's Save to folder writes rule notes; empty: it asks once and stores the answer here |

Example (`config.json`):

```json
{
  "opener": "tmux",
  "token_limit": 300,
  "project_folders": ["~/code"]
}
```

### Desktop-only folders (optional, off by default)

Turn on **Desktop-only folders** and list the folders that should never get terminal tabs, for whatever reason (for example, work for another account that you do only in the desktop app). flow.py then never opens terminal tabs for chats in them; you get manual steps (and band buttons) instead. This setting was called **Account separation** before; its config key is still `separation`, so existing configs keep working.

```bash
flow.py config separation '{"enabled": true, "protected": ["~/work/client"]}'
```

## Trash and restore

A finished chat is kept where it is, so `claude --resume` (or the desktop app) finds it later. Only a chat that handed off at the token limit (`flow relay`), or one you asked to delete (`flow retire`), is retired: once it exits, its history file moves to `~/.claude/session-flow/trash/<date>/<project folder>/`. After `trash_days` days it is deleted for good. The note keeps everything either way.

To bring a chat back, move its `.jsonl` file from the trash back to `~/.claude/projects/<the same project folder>/`, then `claude --resume` in that project finds it.

Every action is logged in `~/.claude/session-flow/flow.log`.

## flow doctor

`flow.py doctor` checks Python, your settings, the Stop hook (missing or installed twice), benAI mods that session-flow now covers (helper-desk, chat-inventory, handoff, cache-clock, brain-dump, reflect, replay-theater, mods: a warning with the `claude plugin uninstall` line for each, since both would draw bars, offers or panes twice), the opener, desktop-only folders, roots, whether notes are gitignored, and the desktop app. Each line is `ok`, `warn` or `FAIL`, with a fix. It exits 1 only on real problems.

## Troubleshooting

| Problem | Fix |
|---|---|
| A long chat never hands off | `flow doctor`: the Stop hook is missing. Install the plugin, or add the hook by hand |
| Hands off twice, or two bands | The plugin and a hand-made Stop hook (or the old `session-flow-buttons` plugin) are both installed. Remove one: `/plugin uninstall session-flow-buttons@customize-claude` |
| No new tab opens; a command is printed | You're on the `print` opener (or Linux without tmux, or a desktop-only folder). Run the printed command, or set `opener` |
| macOS: "not allowed to send Apple events" | System Settings → Privacy & Security → Automation: allow your terminal to control iTerm2 / Terminal |
| New iTerm2 tab starts its own `claude` | Your iTerm2 profile runs `claude` on start. Set `iterm_profile` to a plain profile |
| "a subtask is already running" | Only one runs at a time. Finish it first, or open it with Go to chat |
| "no Result" when finishing | Write the Result section in the note, then finish again |
| A chat was deleted by mistake | See [Trash and restore](#trash-and-restore) |
| Notes show up in `git status` | Add `.session-flow-note/` to `.gitignore` (`flow new` does this for new jobs) |

Testing without opening chats: `FLOW_DRY=1` prints what would happen; `FLOW_MANUAL=1` acts as in the desktop app.

## Limits

- One subtask runs at a time, by design.
- The desktop app can't open or wake chats by itself: you press the band's buttons (or follow the printed step).
- The desktop sidebar's nesting is done by hand (the band says where), and sections are yours to make if you want them; the job tree pane shows the full layout either way.
- Linux and WSL need tmux for automatic tabs.
- Native Windows: printed commands only, untested.

## More

- [SKILL.md](skills/session-flow/SKILL.md): the core rules Claude follows (kept short: every flow chat loads it).
- [reference.md](skills/session-flow/reference.md): every command, setting, opener and desktop-app detail, read only when needed.
- `skills/session-flow/scripts/test_flow.sh`: the test script (no chats are opened).
- [CHANGELOG.md](CHANGELOG.md): what changed in each version.
- [docs/all-in-one-design.md](docs/all-in-one-design.md): the design and the token measurements (`docs/measure/`).

License: MIT.
