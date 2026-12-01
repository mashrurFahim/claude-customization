# Claude Code skills: idea → plan → build → handoff

Six [Claude Code](https://code.claude.com/docs) skills that work alone or together. They turn a rough idea into a planned project, run every job as one ordered chain of sessions with one note per job, build good-looking interfaces, offer a simpler, on-request closeout note, and file each chat under the project it belongs to.

| Skill | What it does | Use it when you say… |
|---|---|---|
| [project-prep](docs/project-prep.md) | Creates or tidies a project, asks you a few key questions, writes a spec-based plan for agents, creates a build team (architect, builder, designer, tester), then builds it phase by phase | "help me create a project", "build Phase 1" |
| [objective-sessions](docs/objective-sessions.md) | Only when you ask for parallel sessions. Splits one objective into a main task, sub tasks and hidden unit tasks, then runs each sub task, with its related units as a checklist, in one grouped session (or subagent), in parallel or in order, collecting all its questions for you in one inbox | "break this down and run it as sessions" |
| [ui-pipeline](docs/ui-pipeline.md) | Builds or redesigns an app's interface in one ordered, low-token run, from brief to design system to browser-checked pages | "build me an app", "redesign this UI" |
| [session-flow](docs/session-flow.md) | Runs every job in one fixed order: one session per step, steps one at a time, a parent waits for its subtasks, a handoff at 250K tokens, finished chats retired, and every result rolled up into one note per job | "start a new job", "split this up", "wrap up" |
| [session-closeout](docs/session-closeout.md) | Only when you name it (session-flow is the default). A minimal closeout: a handoff note and a session board entry, or only a farewell note for a one-off | "close out this session", "wrap up" |
| [session-sort](docs/session-sort.md) | Keeps one job per chat, each in the right place: moves a chat to the project it belongs to (a project, the projects folder for setup across all of them, or Common for one-off questions) so `claude --resume` there finds it, and starts a new ask that is a different job in its own chat | "this chat is in the wrong project", "sort my chats", "should this be a new session?" |

## How they fit together

```mermaid
flowchart LR
    U([You: an idea or objective]) --> PP[project-prep<br/>plan the project]
    U --> SF[session-flow<br/>one job, steps in order]
    U -. "only on request: parallel" .-> OS[objective-sessions<br/>parallel sessions]
    PP -- "build mode, sessions run style" --> OS
    OS -- "new project? plan it first" --> PP
    PP -- "UI projects" --> UI[ui-pipeline<br/>design and build screens]
    OS -- "one per sub task" --> W[Sessions or subagents<br/>builder · designer · tester]
    W --> R[Code, docs and results]
    SF --> R
    R --> NT[session-flow notes<br/>roll up to one note per job]
    R -. "only on request" .-> SC[session-closeout<br/>handoff note and board]
    W --> SS[session-sort<br/>file each chat in its project]
```

`project-prep` plans and `objective-sessions` runs. Neither calls the other's mode back, so they can't loop.

## Mods

[session-flow-buttons](mods/session-flow-buttons/README.md) adds buttons for session-flow's manual steps (start the next session, wake the parent). Install it with `/plugin marketplace add mashrurFahim/claude-skills`, then `/plugin install session-flow-buttons@claude-skills`.

## Install

1. Copy the skills you want into your personal skills folder (available in every project):
   ```bash
   cp -R skills/project-prep skills/objective-sessions skills/ui-pipeline skills/session-flow skills/session-closeout skills/session-sort ~/.claude/skills/
   ```
   Or copy them into one project's `.claude/skills/` folder, to use them only there.
2. Start a new Claude Code session. Skills load when a session starts.
3. Optional: add a **Skill setup** section to your `~/.claude/CLAUDE.md` (see below).

Skills are invoked automatically when your request matches their description, or by name, e.g. `/project-prep`.

## Configuration (optional)

The skills work with no configuration. To tell them about your folders, add this to `~/.claude/CLAUDE.md` and edit the values:

```markdown
## Skill setup
- Projects folders: work → `~/code/work/<name>`, personal → `~/code/personal/<name>`
- Subagents-only folders: `~/code/work` (never start background sessions here)
- Playwright Python: `~/.claude/venvs/playwright/bin/python`
- Design systems folder: `~/.claude/design-systems`
```

| Setting | Used by | Default |
|---|---|---|
| Projects folders | project-prep, session-flow, session-closeout, session-sort | the current directory |
| Subagents-only folders | project-prep, objective-sessions, session-sort (never moves chats there) | none |
| Playwright Python | ui-pipeline, project-prep (UI projects) | `~/.claude/venvs/playwright/bin/python` |
| Design systems folder | ui-pipeline | `~/.claude/design-systems` |

## Requirements

- Claude Code with skills, subagents and (for the sessions run style) background sessions: `claude --bg`, `claude agents`, `claude attach`.
- `git` for code projects.
- **ui-pipeline** also needs these skills or plugins installed: `ui-ux-pro-max`, `frontend-design`, `impeccable`, `baseline-ui`, `web-design-guidelines` and `webapp-testing`, plus Python with Playwright and Chromium:
  ```bash
  python3 -m venv ~/.claude/venvs/playwright
  ~/.claude/venvs/playwright/bin/pip install playwright
  ~/.claude/venvs/playwright/bin/playwright install chromium
  ```
  A missing stage skill is skipped and reported, not fatal.
- **session-flow** hands off at the token limit through a `Stop` hook, and opens, wakes and retires chats in iTerm2 on macOS (manual steps elsewhere). Needs `python3`.
- **session-sort** moves the current chat when it ends, through a `SessionEnd` hook in `settings.json` (see [its doc](docs/session-sort.md)); without the hook, queued moves wait for the next `move-chat.sh run`. Needs `bash`; macOS or Linux.
- **project-prep** works best with Claude Code's built-in `code-review` and `security-review` skills, and the `claude-api` skill for Claude API or Managed Agents projects.

## Docs

- [project-prep](docs/project-prep.md)
- [objective-sessions](docs/objective-sessions.md)
- [ui-pipeline](docs/ui-pipeline.md)
- [session-flow](docs/session-flow.md)
- [session-closeout](docs/session-closeout.md)
- [session-sort](docs/session-sort.md)
- [Review: project-agnostic check and edge cases](docs/review.md)

Diagram sources (Mermaid) are in [docs/diagrams/](docs/diagrams/). GitHub renders them inline.

## Status

| Skill | Tested |
|---|---|
| project-prep | Planning tested end to end on a sample project (interview answered with defaults); build mode tested through objective-sessions |
| objective-sessions | Sessions mode tested: 3 unit sessions (2 parallel), merges, early questions, NEEDS_INPUT inbox and resume. Subagents mode tested (parallel units, NEEDS_INPUT, resume by agent ID); the Desktop app with a subagents-only folder is still to be checked |
| ui-pipeline | In use; not re-tested after the setup paths were made generic |
| session-flow | Order rules tested by script (34 checks: split, one-at-a-time, refusals, gist, roll-up, relay, token hook); live terminal runs passed (nested job A → A1 → A11, A12 → A2 → A, and a forced token-limit relay). The desktop app is not tested yet: it runs on a separate account, so it gets its own test when the skill is installed there |
| session-closeout | In use |
| session-sort | Move script tested (8 checks: move, skip list both ways, bad input, queue while running, move after end); a real chat moved by the SessionEnd hook 4 s after /exit. One-chat-one-job check: 7 of 7 sample asks sorted right (same job, small, new skill, housekeeping, new project, unrelated research) with the CLAUDE.md line added; with the skill alone and no place rule, it mixed up the projects folder and Common, so add the line. Sorting real past chats is still to be tried |

## Credits

`project-prep` draws on OpenAI's [A practical guide to building AI agents](https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/), Anthropic's [Building effective agents](https://www.anthropic.com/research/building-effective-agents), The Pragmatic Engineer's [How OpenAI builds software with a "software factory"](https://newsletter.pragmaticengineer.com/p/openai-software-factory), and the Claude Managed Agents docs. Summaries are in `skills/project-prep/references/agent-guide.md`.

## License

[MIT](LICENSE)
