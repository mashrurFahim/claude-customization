# session-flow

A Claude Code plugin that runs every job the same way: one job per chat, one step at a time, one note per job.

- Each job gets a note: `<project>/.session-flow-note/<job>/NOTE.md`.
- A job that needs several steps splits into subtasks. Each subtask runs in its own new chat, one after another, never in parallel.
- A parent chat waits until its subtasks are done, then rolls up their results. In the end, the root note holds the whole job.
- When a chat gets long (250K tokens by default), it writes a handoff and a fresh chat takes over the same note.
- Every job has a type, like a Git commit (feature, fix, improvement, enhancement, refactor, docs, test, perf, style, build, ci, chore, revert or other), and a task code in its project (A1, A2, … A9, B1 …). Its chats are named with both: `feat[A1]: <job>`, its first subtask `feat[A1|1]: <name>`, a fix on subtask 2 `fix[A1|2|1]: <name>`, so you can tell at a glance which chat is which.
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
- the **job tree pane** (`/flow-tree`), with every job of the project.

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
2. If the job has several real parts, Claude splits it: it adds subtasks (`1-theme-tokens`, `2-settings-toggle`, …), and this chat waits. The first subtask opens in a new chat by itself (a new terminal tab), or, in the desktop app, the band shows **Start next session**.
3. Each subtask chat does its part, writes its **Result** in its note and finishes. The next subtask starts. When the last one finishes, the parent chat wakes up, joins the results and finishes too.
4. When a chat is done, it tells you so. In the terminal, type `/exit` to close it when you like; the chat is kept, and `claude --resume` finds it later.
5. Read the root note: its Result sums up the whole job.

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

## Job tree pane

`/flow-tree` opens a pane with every job of the project this chat is in: subtasks nested, each with a status (running, waiting, token limit, finished, deleted, pending), handoffs, and a progress bar. Press a row for:

- **Go to chat**: brings that chat's terminal tab to the front, or resumes it in a new tab. In the desktop app, the app opens that chat. If no tab can be opened, the `claude --resume` command is copied.
- **Start chat**: only on the next subtask of a waiting job, when no other subtask is running. Opens it in a new tab, or a new desktop chat with its first message filled in.
- **Open note**.

Each feature has its own section, named `[A1] <feature> · YYYY-MM-DD` (its task code and the day it started), with its mother session (`feat[A1]: <feature>`) and its subtasks, fixes and improvements nested below (`feat[A1|1]: …`, `fix[A1|1|1]: …`). A job of another type (a standalone fix, improvement, docs …) is listed under the project with no section. Every row shows its chat name: prefix and task code. Finished sections stay. Press a section's header for **Remove section** (on a standalone fix or improvement: **Remove from pane**): it only hides it from the pane, and its notes and chats are kept. The **N removed from the pane** row lists them again, each with **Show section again**. (`flow hide <job note>` / `flow unhide <job note>` do the same from a terminal; the list is `.session-flow-note/.hidden`.)

The **Job tree pane** setting: `auto` opens it by itself in every chat session-flow starts or claims (a new job's root, each subtask, fix or improvement, a relay successor, a woken parent), right when the chat starts: on the session-flow first message, or right after `flow new` / `flow claim`. In a terminal narrower than 144 columns a pane that opens on its own waits; a toast then says to type `/flow-tree`. `manual` opens it only with `/flow-tree`, `off` never.

## Settings

All settings live in one file: `~/.claude/session-flow/config.json` (or `$CLAUDE_CONFIG_DIR/session-flow/config.json`). A missing file or key means the default.

**Plugin install questions** (change them later with `/config`). At each chat start, the plugin writes an answer into `config.json` only when it differs from the default (the first time) or when you changed it since, so values you set by hand are kept.

| Question | Key | Default |
|---|---|---|
| Desktop-only folders (never open terminal tabs) | `separation.enabled` | off |
| Desktop-only folder list (comma-separated) | `separation.protected` | none |
| Terminal opener | `opener` | `auto` |
| Trash days | `trash_days` | `7` |
| Token limit (thousands) | `token_limit` | `250` (250K tokens) |
| Job tree pane | (plugin only) | `auto` |

**All keys in `config.json`.** Show them with `flow.py config`, set one with `flow.py config <key> <value>`, reset one with `flow.py config <key> --unset`.

| Key | Default | Meaning |
|---|---|---|
| `token_limit` | `250` | context size, in thousands of tokens, at which a chat hands off (`250` = 250K). A value of 10000 or more is read as raw tokens, so old configs keep working |
| `folder_limits` | `{}` | a different limit in a folder, in thousands, e.g. `{"~/big-repo": 400}` |
| `note_root` | `"git"` | where notes live: `git` (repo root, else the folder), `folder` (the chat's folder), or one fixed folder for all notes |
| `separation` | `{"enabled": false, "protected": []}` | desktop-only folders: the folders listed under `protected` never get terminal tabs, only manual steps |
| `opener` | `"auto"` | `auto`, `iterm`, `terminal`, `tmux` or `print` |
| `iterm_profile` | `""` | iTerm2 profile for new tabs (empty: default). Use one that doesn't start `claude` by itself |
| `launcher` | `""` | your own opener script (advanced; see SKILL.md) |
| `auto_retire` | `false` | no longer used: finished chats are always kept (accepted so old configs stay valid) |
| `trash_days` | `7` | days a chat stays in the trash |
| `roots` | `[]` | note folders `flow tree --json` shows by default (globs allowed) |
| `project_folders` | `[]` | parent folders whose subfolders are each a project (for the job tree pane) |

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

`flow.py doctor` checks Python, your settings, the Stop hook (missing or installed twice), the opener, desktop-only folders, roots, whether notes are gitignored, and the desktop app. Each line is `ok`, `warn` or `FAIL`, with a fix. It exits 1 only on real problems.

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

- [SKILL.md](skills/session-flow/SKILL.md): the full rules Claude follows, and every command.
- `skills/session-flow/scripts/test_flow.sh`: the test script (no chats are opened).

License: MIT.
