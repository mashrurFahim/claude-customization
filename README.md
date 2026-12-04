# Claude Code skills: idea → plan → build → handoff

Six [Claude Code](https://code.claude.com/docs) skills that work alone or together. They turn a rough idea into a planned project, run every job as one ordered chain of sessions with one note per job, build good-looking interfaces, offer a simpler, on-request closeout note, and file each chat under the project it belongs to.

| Skill | What it does | Use it when you say… |
|---|---|---|
| [project-prep](skills/project-prep/README.md) | Creates or tidies a project, asks you a few key questions, writes a spec-based plan for agents, creates a build team (architect, builder, designer, tester), then builds it phase by phase | "help me create a project", "build Phase 1" |
| [objective-sessions](skills/objective-sessions/README.md) | Only when you ask for parallel sessions. Splits one objective into a main task, sub tasks and hidden unit tasks, then runs each sub task, with its related units as a checklist, in one grouped session (or subagent), in parallel or in order, collecting all its questions for you in one inbox | "break this down and run it as sessions" |
| [ui-pipeline](skills/ui-pipeline/README.md) | Builds or redesigns an app's interface in one ordered, low-token run, from brief to design system to browser-checked pages | "build me an app", "redesign this UI" |
| [session-flow](plugins/session-flow/skills/session-flow/README.md) | Runs every job in one fixed order: one session per step, steps one at a time, a parent waits for its subtasks, a handoff at the token limit, finished chats retired, and every result rolled up into one note per job. A plugin, for the terminal and the desktop app | "start a new job", "split this up", "wrap up" |
| [session-closeout](skills/session-closeout/README.md) | Only when you name it (session-flow is the default). A minimal closeout: a handoff note and a session board entry, or only a farewell note for a one-off | "close out this session", "wrap up" |
| [session-sort](skills/session-sort/README.md) | Keeps one job per chat, each in the right place: moves a chat to the project it belongs to (a project, the projects folder for setup across all of them, or Common for one-off questions) so `claude --resume` there finds it, and starts a new ask that is a different job in its own chat | "this chat is in the wrong project", "sort my chats", "should this be a new session?" |

## Folder layout

Everything here is one of three kinds of Claude customization, and each custom thing gets its own folder:

```
customize-claude/
├── .claude-plugin/marketplace.json   the marketplace: lists the plugins
├── skills/        one folder per standalone skill (SKILL.md, scripts, README.md, diagram.mmd)
├── plugins/       one folder per plugin; hooks, mods (bands, panes), commands and subagents live inside it
└── connectors/    one folder per custom connector (MCP server)
```

A hook, mod, slash command or subagent is never a top-level folder: it ships inside the plugin it belongs to. `skills/session-flow` is a link to the skill inside the session-flow plugin, so it can still be copied by hand.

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

## Plugins

[session-flow](plugins/session-flow/README.md) is a plugin: the skill plus its Stop hook, a band of buttons above the prompt for steps it can't do by itself, and the Session flow pane (`/flow`: this project's jobs, and what this chat used). Install it with:

```
/plugin marketplace add mashrurFahim/customize-claude
/plugin install session-flow@customize-claude
```

The older `session-flow-buttons` mod was folded into this plugin and removed from the marketplace. If you still have it, run `/plugin uninstall session-flow-buttons@customize-claude`.

## Install

1. Copy the skills you want into your personal skills folder (available in every project):
   ```bash
   cp -RL skills/project-prep skills/objective-sessions skills/ui-pipeline skills/session-closeout skills/session-sort ~/.claude/skills/
   ```
   Or copy them into one project's `.claude/skills/` folder, to use them only there.
   For session-flow, install the plugin (see [Plugins](#plugins)); to copy it by hand, follow [its README](plugins/session-flow/README.md#by-hand-skill-only).
2. Start a new Claude Code session. Skills load when a session starts.
3. Optional: add a **Skill setup** section to your `~/.claude/CLAUDE.md` (see below).

Skills are invoked automatically when your request matches their description, or by name, e.g. `/project-prep`.

## Configuration (optional)

The skills work with no configuration. (session-flow has its own settings, in `~/.claude/session-flow/config.json`; see [its README](plugins/session-flow/README.md#settings).) To tell them about your folders, add this to `~/.claude/CLAUDE.md` and edit the values:

```markdown
## Skill setup
- Projects folders: work → `~/code/work/<name>`, personal → `~/code/personal/<name>`
- Subagents-only folders: `~/code/work` (never start background sessions here)
- Playwright Python: `~/.claude/venvs/playwright/bin/python`
- Design systems folder: `~/.claude/design-systems`
```

| Setting | Used by | Default |
|---|---|---|
| Projects folders | project-prep, session-closeout, session-sort | the current directory |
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
- **session-flow** needs `python3` (3.8+). New chats open in iTerm2, Terminal.app or tmux, or as printed commands; in the desktop app, the band's buttons do the steps. macOS fully; Linux and WSL with tmux or printed commands; native Windows untested. See [its README](plugins/session-flow/README.md).
- **session-sort** moves the current chat when it ends, through a `SessionEnd` hook in `settings.json` (see [its doc](skills/session-sort/README.md)); without the hook, queued moves wait for the next `move-chat.sh run`. Needs `bash`; macOS or Linux.
- **project-prep** works best with Claude Code's built-in `code-review` and `security-review` skills, and the `claude-api` skill for Claude API or Managed Agents projects.

## Docs

- [project-prep](skills/project-prep/README.md)
- [objective-sessions](skills/objective-sessions/README.md)
- [ui-pipeline](skills/ui-pipeline/README.md)
- [session-flow](plugins/session-flow/skills/session-flow/README.md) and its [plugin README](plugins/session-flow/README.md)
- [session-closeout](skills/session-closeout/README.md)
- [session-sort](skills/session-sort/README.md)
- [Review: project-agnostic check and edge cases](skills/REVIEW.md)

Each skill's Mermaid diagram source sits in its folder as `diagram.mmd`; the overview is [overview.mmd](overview.mmd). GitHub renders them inline.

## Status

| Skill | Tested |
|---|---|
| project-prep | Planning tested end to end on a sample project (interview answered with defaults); build mode tested through objective-sessions |
| objective-sessions | Sessions mode tested: 3 unit sessions (2 parallel), merges, early questions, NEEDS_INPUT inbox and resume. Subagents mode tested (parallel units, NEEDS_INPUT, resume by agent ID); the Desktop app with a subagents-only folder is still to be checked |
| ui-pipeline | In use; not re-tested after the setup paths were made generic |
| session-flow | `test_flow.sh`: 302 checks (order rules, refusals, gist, roll-up, relay and stale handoffs, token hook, settings, every opener, clean env for launched terminals, the lock, doctor incl. the benAI mods warning). `claude plugin test`: 77 checks of the band, its modules and the pane's tabs (Jobs, This chat, Replay, Settings). `claude plugin validate`: passes. Fresh-user install (empty config, plugin from the marketplace, `flow doctor`, a full job with FLOW_DRY and with the print opener, a subtask relayed twice) passed. Live runs in iTerm2 and Terminal.app passed. tmux: covered by `test_flow.sh` only (not installed here). Desktop app: tested by hand |
| session-closeout | In use |
| session-sort | Move script tested (8 checks: move, skip list both ways, bad input, queue while running, move after end); a real chat moved by the SessionEnd hook 4 s after /exit. One-chat-one-job check: 7 of 7 sample asks sorted right (same job, small, new skill, housekeeping, new project, unrelated research) with the CLAUDE.md line added; with the skill alone and no place rule, it mixed up the projects folder and Common, so add the line. Sorting real past chats is still to be tried |

## Credits

`project-prep` draws on OpenAI's [A practical guide to building AI agents](https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/), Anthropic's [Building effective agents](https://www.anthropic.com/research/building-effective-agents), The Pragmatic Engineer's [How OpenAI builds software with a "software factory"](https://newsletter.pragmaticengineer.com/p/openai-software-factory), and the Claude Managed Agents docs. Summaries are in `skills/project-prep/references/agent-guide.md`.

## License

[MIT](LICENSE)
