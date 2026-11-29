# session-sort

**File each chat under the project it belongs to, even when it was started in the wrong one.**

## What it is
A Claude Code skill that reads a chat, decides where it belongs, and moves it there, so `claude --resume` in that project finds it. It is for the moment you notice you asked a project question in another project's tab, or a quick question inside a project.

## Who it's for
- Anyone with several projects open in terminal tabs who loses track of which tab is which.
- Anyone who wants each project's `/resume` list to hold only that project's chats.

## Where a chat can go
1. **A project:** a folder directly in your projects folder (from "Skill setup" in `~/.claude/CLAUDE.md`).
2. **The projects folder itself:** setup that spans all projects (Claude Code config, accounts, terminal, skills, mods, hooks, shared rules).
3. **Common** (`<projects folder>/Common`): one-off tasks and quick questions that belong to no project.

It never moves chats into or out of a subagents-only or company folder, or a folder listed in `~/.claude/session-sort.skip`.

## What it does
1. **Lists the places** and reads each project's `CLAUDE.md` or `README.md` first lines.
2. **Judges the chat by its work,** not by the folder it runs in: files read and changed, commands, the project named in the asks. A mixed chat goes where most of the work went, and the other parts are offered a note or a fresh chat in their own place.
3. **Says where it belongs and why,** in two or three lines. It asks only when two places are close.
4. **Moves it.** The current chat is queued and moves the moment it ends (/exit, ctrl+c, closing the tab). Other chats move at once; any that are still running are queued.
5. **Optionally continues now:** it writes a short handoff and starts a fresh chat in the right project (on macOS with iTerm2 and the handoff launcher).

```mermaid
flowchart TD
    A([wrong project? / sort my chats]) --> B[List projects, the projects folder, Common]
    B --> C[Read what the chat did]
    C --> D{Where does most of the work belong?}
    D -->|already right| E([Say so, stop])
    D -->|close call| F[Ask one question]
    D -->|clear| G[move-chat.sh queue / now]
    F --> G
    G --> H{Chat running?}
    H -->|yes| I[Queued: moves when it ends<br/>SessionEnd hook]
    H -->|no| J[Moved now]
```

## The move script
`skills/session-sort/scripts/move-chat.sh` does every move. It never edits a chat, only moves its file and folder, and logs each move to `~/.claude/session-moves.log`.

| Command | What it does |
|---|---|
| `move-chat.sh queue <session id> <folder>` | Queue a move; a running chat moves once it ends |
| `move-chat.sh now <session id> <folder>` | Move now, or queue if that chat is still running |
| `move-chat.sh run` | Move every queued chat that has ended |
| `move-chat.sh after-exit` | For the SessionEnd hook: waits for this Claude process to exit, then runs the queue |
| `move-chat.sh where <session id>` | Print the history folder that holds a chat |

Undo a move by moving it back with `now`.

## Setup
Add a `SessionEnd` hook to `~/.claude/settings.json`, with the path where the skill is installed:

```json
"hooks": {
  "SessionEnd": [{ "hooks": [{ "type": "command", "command": "\"$HOME/.claude/skills/session-sort/scripts/move-chat.sh\" after-exit", "timeout": 5 }] }]
}
```

To protect folders, list them one per line in `~/.claude/session-sort.skip`.

## Limits
- A chat moves whole; it can't be split between projects.
- Moving needs the chat to have ended, because a running chat keeps writing to its file.
- Chats in the Claude Desktop app are not touched.
