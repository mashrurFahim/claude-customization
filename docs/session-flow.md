# session-flow

**One fixed order for every session: one job per session, one step at a time, one note per job.**

## What it is
A Claude Code plugin (a skill, a small script `flow.py`, a Stop hook, a band of buttons and a job tree pane) that runs each job as a tree of sessions. Each job gets a folder of notes at `<project>/session-flow-note/<job>/NOTE.md`. A job that splits gets subtasks, each in its own new session, run one after another, never in parallel. A parent session waits until all its subtasks are done, then rolls up their results. Finished sessions are retired (their chats go to a 7-day trash), so no sessions are left over. You only deal with the notes.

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
    R -->|no, parent exists| WK[Wake the parent:<br/>roll up, then finish]
    WK --> F
    R -->|no parent| D([Job complete:<br/>the root note holds everything])
    W -. "token limit (250K), no open subtasks" .-> H[Write Handoff<br/>flow relay: fresh session, same note]
    H --> W
```

- **`flow.py` makes every decision:** which session opens next, which one wakes, which one is retired. It refuses to finish a parent with an open subtask, to finish without a Result, to start a second subtask while one runs, and to hand off a session that has open subtasks.
- **Gist:** each step's "Gist out" is copied into the next sibling's "Gist in". Each step's Result is copied into the parent's "Children's results".
- **Token limit:** a Stop hook reads the chat's context size from its transcript. At the limit (250K by default; set in thousands, so `token_limit: 250` means 250K) it asks the session once to write a Handoff and relay to a fresh session on the same note.
- **Terminal:** new sessions open in a new tab through an opener: iTerm2, Terminal.app, tmux, or `print` (the command is printed for you to run). `auto` picks one. A waiting parent is woken by typing into its tab.
- **Retiring:** a finished chat asks you to type `/exit`; its history then moves to the trash (`~/.claude/session-flow/trash/<date>/`), emptied after 7 days. Move a `.jsonl` back to `~/.claude/projects/<folder>/` to restore it.
- **Desktop app:** opening, waking and deleting chats can't be scripted there, so `flow.py` saves a manual step. The plugin's band turns it into a button (**Start next session** opens a new chat with its first message filled in; the parent is woken by itself).
- **Job tree pane:** `/flow-tree` shows every job of the project with its subtasks and their status, with **Go to chat**, **Start chat** and **Open note**.
- **Account separation** (optional, off by default): listed folders never get terminal tabs, only manual steps.

## Use it when you say
- "Start a new job: …", or `/session-flow`
- "This needs a few steps", "add a fix for …"
- "We're done", "wrap up", "close out"

## Install
```
/plugin marketplace add mashrurFahim/claude-customization
/plugin install session-flow@claude-customization
```
The plugin brings the skill, the Stop hook, the band and the job tree pane. To install the skill by hand instead, see the [plugin README](../plugins/session-flow/README.md#by-hand-skill-only).

Needs Python 3.8+. Works on macOS (terminal and desktop app), Linux and WSL (tmux, or printed commands). Native Windows: printed commands only, untested.

The [plugin README](../plugins/session-flow/README.md) has the first-job walkthrough, all settings, `flow doctor`, trash and restore, and troubleshooting.

## Tests
`plugins/session-flow/skills/session-flow/scripts/test_flow.sh` checks the order rules, refusals, gist and roll-up, relay, the token hook, settings, openers, the lock and `doctor`, without opening any chats. `claude plugin test plugins/session-flow` checks the band and the pane.
