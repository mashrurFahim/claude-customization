# session-flow

**One fixed order for every session: one job per session, one step at a time, one note per job.**

## What it is
A Claude Code skill and a small script (`flow.py`) that run each job as a tree of sessions. Each job gets a folder of notes at `<project>/session-flow-note/<job>/NOTE.md`. A job that splits gets subtasks, each in its own new session, run one after another, never in parallel. A parent session waits until all its subtasks are done, then rolls up their results. Finished sessions are retired (their chats go to a 7-day trash), so no sessions are left over. You only deal with the notes.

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
    W -. "250K tokens, no open subtasks" .-> H[Write Handoff<br/>flow relay: fresh session, same note]
    H --> W
```

- **`flow.py` makes every decision:** which session opens next, which one wakes, which one is retired. It refuses to finish a parent with an open subtask, to finish without a Result, to start a second subtask while one runs, and to hand off a session that has open subtasks.
- **Gist:** each step's "Gist out" is copied into the next sibling's "Gist in". Each step's Result is copied into the parent's "Children's results".
- **Token limit:** a Stop hook reads the chat's context size from its transcript. At 250K (set in `~/.claude/session-flow/config.json`) it asks the session once to write a Handoff and relay to a fresh session on the same note.
- **Retiring:** in the terminal, the finished chat types `/exit` into its own iTerm tab, the tab closes, and the chat file moves to `~/.claude/session-flow/trash/<date>/`. The trash is emptied after 7 days.
- **Desktop app:** opening chats and deleting them can't be automated there, so `flow.py` prints a one-line manual step instead. Not tested yet: the desktop app runs on a separate account, so test it when installing the skill there. The [session-flow-buttons](../mods/session-flow-buttons/README.md) mod turns these manual steps into buttons above the prompt, and wakes the parent chat by itself.

## Use it when you say
- "Start a new job: …", or `/session-flow`
- "This needs a few steps", "add a fix for …"
- "We're done", "wrap up", "close out"

## Setup
- Link the skill into `~/.claude/skills/session-flow`.
- Add the Stop hook from the skill's "Settings" section to `~/.claude/settings.json`.
- Terminal automation needs macOS, iTerm2 and `~/.claude-shared/hooks/iterm-claude.sh`.

## Tests
`skills/session-flow/scripts/test_flow.sh` checks the order rules, the refusals, gist and roll-up, relay and the token hook, without opening any chats.
