# session-flow

**One fixed order for every session: one job per session, one step at a time, one note per job.**

## What it is
A Claude Code plugin (a skill, a small script `flow.py`, a Stop hook, a band of buttons and a job tree pane) that runs each job as a tree of sessions. Each job gets a folder of notes at `<project>/.session-flow-note/<job>/NOTE.md`. A job that splits gets subtasks, each in its own new session, run one after another, never in parallel. A parent session waits until all its subtasks are done; then flow.py rolls their results up into its note (or a fresh roll-up chat does, when joining needs a model). Finished sessions are retired (their chats go to a 7-day trash), so no sessions are left over. You only deal with the notes.

## Who it's for
- Anyone who loses track of open sessions, or can't tell whether a job is done.
- Anyone who wants handoffs to happen the same way every time, without deciding when and how.

## How it runs

```
fix-login-bug/NOTE.md          A
  1-find-cause/NOTE.md         A1
    1-read-logs/NOTE.md        A11
    2-reproduce/NOTE.md        A12
  2-patch-and-test/NOTE.md     A2
```

```mermaid
flowchart TD
    S([New job]) --> N[flow new: root note]
    N --> W[Work on the Task]
    W --> Q{Splits, new item,<br/>or fix needed?}
    Q -->|yes| AD[flow add, then flow split<br/>this session waits]
    AD --> C[Next subtask opens<br/>in a new session]
    C --> W
    Q -->|no| F[Write Result and Gist out<br/>flow finish]
    F --> R{Parent has more<br/>open subtasks?}
    R -->|yes| C
    R -->|no, parent exists| WK[flow.py rolls the parent up<br/>or a fresh roll-up chat does]
    WK --> R
    R -->|no parent| D([Job complete:<br/>the root note holds everything])
    W -. "token limit (150K), no open subtasks" .-> H[Write Handoff<br/>flow relay: fresh session, same note]
    H --> W
```

- **`flow.py` makes every decision:** which session opens next, when a parent rolls up, which one is retired. It refuses to finish a parent with an open subtask, to finish without a Result, to start a second subtask while one runs, and to hand off a session that has open subtasks.
- **Gist:** each step's "Gist out" is copied into the next sibling's "Gist in". Each step's Result is copied into the parent's "Children's results".
- **Token limit:** a Stop hook reads the chat's context size from its transcript. At the limit (150K by default; set in thousands, so `token_limit: 150` means 150K) it asks the session once to write a Handoff and relay to a fresh session on the same note.
- **Terminal:** new sessions open in a new tab through an opener: iTerm2, Terminal.app, tmux, or `print` (the command is printed for you to run). `auto` picks one. A waiting parent is never woken: flow.py rolls it up.
- **Retiring:** a finished chat asks you to type `/exit`; its history then moves to the trash (`~/.claude/session-flow/trash/<date>/`), emptied after 7 days. Move a `.jsonl` back to `~/.claude/projects/<folder>/` to restore it.
- **Desktop app:** opening, waking and deleting chats can't be scripted there, so `flow.py` saves a manual step. The plugin's band turns it into a button (**Start next session** opens a new chat with its first message filled in).
- **Model router:** every note gets a suggested model and effort from its type and size (`suggested:` header); `flow.py model <note> <model> [effort]`, or the band and pane buttons, pick another. New chats start with `--model`/`--effort` from the pick, else the suggestion. It never picks by itself.
- **Session flow pane:** `/flow` (alias `/flow-tree`) with tabs Task (only this chat's job: status, subtasks, and this chat's to-do list under its row; chat details folded below), All jobs (every job of the project with its subtasks and status, **Go to chat**, **Start chat**, **Open note**), Replay and Settings (on/off per module, token limit, router, opener).
- **Desktop-only folders** (optional, off by default; config key `separation`): listed folders never get terminal tabs, only manual steps.

## Use it when you say
- "Start a new job: …", or `/session-flow`
- "This needs a few steps", "add a fix for …"
- "We're done", "wrap up", "close out"

## Install
```
/plugin marketplace add mashrurFahim/customize-claude
/plugin install session-flow@customize-claude
```
The plugin brings the skill, the Stop hook, the band and the job tree pane. To install the skill by hand instead, see the [plugin README](../../README.md#by-hand-skill-only).

Needs Python 3.8+. Works on macOS (terminal and desktop app), Linux and WSL (tmux, or printed commands). Native Windows: printed commands only, untested.

The [plugin README](../../README.md) has the first-job walkthrough, all settings, `flow doctor`, trash and restore, and troubleshooting.

## Tests
`plugins/session-flow/skills/session-flow/scripts/test_flow.sh` checks the order rules, refusals, gist and roll-up, relay, the token hook, settings, openers, the lock and `doctor`, without opening any chats. `claude plugin test plugins/session-flow` checks the band, its modules and the pane's tabs, Settings included (77 checks).
