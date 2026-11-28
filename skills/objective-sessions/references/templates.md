# Templates

## PLAN.md (the mother plan)
```markdown
# [<group>] <objective in plain words>
Mother session: [<group>] 0 main · Created: <date> · Run mode: <sessions|subagents> · Group branch: obj/<group> (if git)
Done when: <main task done-when>

## Sessions
| # | Session (units) | Run | After | Risk | Model | Status |
|---|---|---|---|---|---|---|
| 1 | prep (1.1–1.3) | parallel | – | L | opus | pending |
| 2 | cook (2.1–2.4) | sequence | 1 | M | opus | pending |
| – | plate (3.1) | inline (mother) | 2 | L | – | pending |

## Units
| ID | Unit | Session | Hidden? | Status |
|---|---|---|---|---|
| 1.1 | get-ingredients | 1 | – | pending |
| 1.2 | chop-vegetables | 1 | – | pending |
| 1.3 | beat-eggs | 1 | hidden | pending |

Status values: pending · running · NEEDS_INPUT · PASS · FAIL · BLOCKED
## Inbox (questions waiting for the user)
- <unit id>: <question> (asked <time>) → <answer, once given>
## Log
- <time> <session> <status> <one line>
```

## cards/<n>-<slug>.md (one card per session)
```markdown
# [<group>] <n> <slug> (<first>–<last>)
Objective: <one line> · Risk: <highest unit risk>
Goal: <what this session delivers>
Inputs: <paths to earlier results/files, or "none">
May touch: <paths/globs> · Must not touch: everything else

## Checklist (in order)
- [ ] <n>.1 <unit>: <steps, micro-steps included> · Done when: <check>
- [ ] <n>.2 <unit> (hidden): <steps> · Done when: <check>
- [ ] <n>.3 <unit>: <steps> · Done when: <check> · Needs you: before this unit: <question>. Options: <A (recommended)>, <B>

Result file: .claude/objective-results/<n>.md (relative to your working folder; it is git-ignored, so don't commit it). Use the result format below, and end it with exactly one of `STATUS: PASS`, `STATUS: FAIL`, `STATUS: BLOCKED` or `STATUS: NEEDS_INPUT`.
Rules: read only this card and the named files; work through the checklist in order and do only what it lists; check each unit's "done when" with evidence; in a git worktree, commit on its branch and name it in Output; list other issues as suggestions; if a unit is blocked or needs an answer, first finish the units that don't depend on it, then write BLOCKED or NEEDS_INPUT (with Question and Options), end your turn and wait, and continue from there once the answer arrives; a message the user types to you directly overrides this card.

## Your answers
- Q: <question> → A: <answer>   (the mother fills this in; empty if none)
```

## .claude/objective-results/<n>.md (written by the session)
```markdown
# <n> <slug>
- <n>.1 PASS: <evidence: command → short result>
- <n>.2 PASS: <evidence>
- <n>.3 NEEDS_INPUT: <what's waiting>
Output: <paths / branch / commit>
Suggestions: <optional, 1–2 lines>
STATUS: PASS | FAIL | BLOCKED (<reason>) | NEEDS_INPUT
```
When the status is NEEDS_INPUT, add these lines before it:
```markdown
Question: <one clear question>
Options: <A (recommended)> | <B> | <C>
```

## Launch command (sessions mode, one per session)
```bash
cd <project root>
claude --bg \
  -n "[<group>] <n> <slug> (<first>–<last>)" \
  --model claude-opus-5-5 \
  --permission-mode auto \
  [-w <group>-<n> --settings '{"worktree":{"baseRef":"head"}}']   `# git repo + edits code; the worktree starts from the group branch` \
  [--agent builder]          `# if .claude/agents/builder.md exists (designer / tester likewise)` \
  "You are session <n> of group <group>. Read <absolute path>/cards/<n>-<slug>.md and follow it exactly. Write your result to the result file it names, then stop."
```
- Speed: standard. Don't pass fast mode. Effort: the default; don't pass `--effort` unless the user asks.
- A check session runs on Sonnet: use `--model sonnet --agent tester` if that agent exists.
- The `--bg` command prints a short id. Note it in PLAN.md's Log.
- To look in on a session: `claude attach "[<group>] <n>"`. To list everything: `claude agents`.

## Waiting (sessions mode, no polling)
1. Use `ListAgents` to find the child's row by its name, `[<group>] <n> …`.
2. Call `SendMessage` with `to: <that name>`, `notify_when_idle: true` and no message.
3. On the idle notice, read the session's `.claude/objective-results/<n>.md` (inside its worktree, if it has one).

If `SendMessage` can't reach it, use `Monitor` with an until-loop on `test -f <result file>`, with a timeout of 30 minutes per session.

## Subagents mode (subagents-only folders, Desktop app, or Lean)
Agent tool call, one per session:
- description: "[<group>] <n> <slug> (<first>–<last>)"   (shown in the tasks pane)
- subagent_type: builder | designer | tester   (if the project's .claude/agents/ has them)
- model: opus (build) | sonnet (check)
- isolation: "worktree"   (git repo + edits code)
- run_in_background: true   (parallel sessions)
- prompt: "You are session <n> of group <group>. Read <absolute path>/cards/<n>-<slug>.md and follow it exactly. Write your result to the result file it names, then stop."

To resume after NEEDS_INPUT or a failure, use SendMessage with `to` set to the subagent's agent ID (from the launch result) and a one-line message. The subagent continues with its context intact.
