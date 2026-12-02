# Review: project-agnostic check and edge cases

Reviewed on 2026-11-28, across all four skills.

## Project-agnostic check
| Found | Skill | Fix |
|---|---|---|
| A hard-coded workspace root with work and personal folders | project-prep, session-closeout | Now read from an optional **Skill setup** section in `~/.claude/CLAUDE.md`. Default: the current directory |
| A hard-coded "company folder must use the Desktop app" rule | project-prep, objective-sessions | Generalised to **subagents-only folders** (from Skill setup), plus automatic subagents mode in the Claude Desktop app |
| Hard-coded design-systems and Playwright paths | ui-pipeline, project-prep's tester and designer templates | Now come from Skill setup, with defaults. The templates use `<PLAYWRIGHT_PY>` and `<UI_CHECK>` placeholders that project-prep fills in when copying |
| Personal dates and project names in the text | session-closeout | Removed |

Result: no user-specific paths, names, accounts or dates remain in the skills.

## Edge cases found by live tests (fixed)
| Edge case | Fix |
|---|---|
| Background sessions refuse an untrusted folder, and trust isn't inherited from parent folders | A trust check before launch (reads the active config folder's `.claude.json`); asks the user to trust the folder once |
| Worktrees branched from `main`, missing earlier units' merged work | Launch with `worktree.baseRef: head`, with the mother checkout on the group branch |
| A session in a worktree can't write outside it, so result files were lost | Results go to `.claude/objective-results/<n>.md` inside each session's own working folder |
| Units weren't told to commit in their worktree | A commit rule is now in every card |
| `claude logs` returns 100 KB or more of raw terminal output | Never used for results; result files and git are used instead |
| Each subagent or session starts at about 40,000 tokens, even for a tiny unit | **One session per sub task**: related units share a session as a checklist; a separate session only for big parallel work, a different role, high risk, or context limits; tiny sub tasks go inline. Failed sessions are resumed, not relaunched. Aim for 2 to 6 sessions per objective. project-prep's build mode batches related tasks the same way |
| A unit reported `STATUS: DONE`, which isn't an allowed value | The card lists the 4 allowed values, and the mother verifies "done when" itself for anything else |

## Edge cases found by review (handled in the text)
- **Project agents load at session start:** a team created mid-session can't be called by name until a new session starts. Workaround documented.
- **A CLI without `claude --bg`:** falls back to subagents.
- **The mother session ends or crashes:** resumes from PLAN.md, the result files and git.
- **Same group name twice:** a `-2` suffix.
- **No answer from the user:** units stay paused at no token cost, and the question stays in the PLAN.md inbox.
- **Merge conflicts between parallel units:** the later unit is relaunched to rebase and resolve.
- **Permission prompts inside a background session:** shown as idle with no result, and the user is told to attach.
- **A missing dependency skill:** that stage or part is skipped and reported.
- **Model IDs age:** the docs say to use the latest Opus to build and the latest Sonnet to check.
- **Non-software objectives:** use objective-sessions without project-prep.

## Known limits (not fixable inside a skill)
- In the Claude Desktop app you can't type into a subagent directly. You type to the mother session.
- Background sessions don't appear in the Claude Desktop app. Use `claude agents` or agent view in a terminal.
- Each background session costs more to start than a subagent. Use the subagents mode or the Lean budget when cost matters most.

## Not yet tested
- objective-sessions subagents mode **inside the Desktop app with a subagents-only folder** (the mechanics were tested outside it: parallel units, NEEDS_INPUT, resume by agent ID)
- the project-prep interview with real answers from a person (it was tested with the recommended defaults)
- ui-pipeline after the setup paths were made generic
