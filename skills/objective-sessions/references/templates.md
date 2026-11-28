# Templates

## PLAN.md (the mother plan)
```markdown
# [<group>] <objective in plain words>
Mother session: [<group>] 0 main · Created: <date> · Group branch: obj/<group> (if git)
Done when: <main task done-when>

## Tree
| ID | Unit | Sub task | Run | After | Risk | Model | Status |
|---|---|---|---|---|---|---|---|
| 1.1 | get-ingredients | 1 Prep | parallel | – | L | opus | pending |
| 1.2 | chop-vegetables | 1 Prep | parallel | 1.1 | L | opus | pending |
| 2.1 | beat-eggs (hidden) | 2 Cook | sequence | – | L | opus | pending |

Status values: pending · running · NEEDS_INPUT · PASS · FAIL · BLOCKED
## Inbox (questions waiting for the user)
- <id>: <question> (asked <time>) → <answer, once given>
## Waves
1: 1.1 · 2: 1.2, 2.1 · …
## Log
- <time> <id> <status> <one line>
```

## units/<id>-<slug>.md (the unit card)
```markdown
# [<group>] <id> <slug>
Objective: <one line> · Sub task: <n name> · Risk: <L|M|H>
Goal: <what this unit produces>
Inputs: <paths to earlier results/files, or "none">
Steps:
1. <step> (micro-steps included here)
2. …
May touch: <paths/globs> · Must not touch: everything else
Done when: <command or observable check>
Needs you: <no | yes, before step <n>: <question> — options: <A (recommended)>, <B>>
Result file: .claude/unit-results/<id>.md (relative to your working folder; it is git-ignored, so don't commit it). Use the result format below, and end it with exactly one of `STATUS: PASS`, `STATUS: FAIL`, `STATUS: BLOCKED` or `STATUS: NEEDS_INPUT`.
Rules: read only this card and the named files; do only this unit; if you are in a git worktree, commit your work on its branch and put the branch name in Output; list other issues as suggestions; if blocked, write STATUS: BLOCKED and stop; at a "Needs you" point or an unsettled decision, write STATUS: NEEDS_INPUT with Question and Options, end your turn and wait, then continue from there once the answer arrives; a message the user types to you directly overrides this card.

## Your answers
- Q: <early question> → A: <answer>   (the mother fills this in; empty if none)
```

## .claude/unit-results/<id>.md (written by the unit session)
```markdown
# <id> <slug>
Did: <1–3 lines>
Output: <paths / branch / commit>
Evidence: <command> → <short result>
Suggestions: <optional, 1–2 lines>
STATUS: PASS | FAIL | BLOCKED (<reason>) | NEEDS_INPUT
```
When the status is NEEDS_INPUT, add these lines before it:
```markdown
Question: <one clear question>
Options: <A (recommended)> | <B> | <C>
Done so far: <1 line>
```

## Launch command (one per unit)
```bash
cd <project root>
claude --bg \
  -n "[<group>] <id> <slug>" \
  --model claude-opus-5-5 \
  --permission-mode auto \
  [-w <group>-<id> --settings '{"worktree":{"baseRef":"head"}}']   `# git repo + unit edits code; the worktree starts from the group branch` \
  [--agent builder]          `# if .claude/agents/builder.md exists (designer / tester likewise)` \
  "You are unit <id> of group <group>. Read <absolute path>/units/<id>-<slug>.md and follow it exactly. Write your result to the result file it names, then stop."
```
- Speed: standard. Don't pass fast mode. Effort: the default; don't pass `--effort` unless the user asks.
- A check or review unit runs on Sonnet: use `--model sonnet --agent tester` if that agent exists.
- The `--bg` command prints a short id. Note it in PLAN.md's Log.
- To look in on a unit: `claude attach "[<group>] <id>"`. To see its last output: `claude logs "[<group>] <id>"`. To list everything: `claude agents`.

## Waiting (no polling)
1. Use `ListAgents` to find the child's row by its name, `[<group>] <id> …`.
2. Call `SendMessage` with `to: <that name>` and `notify_when_idle: true`, and no message.
3. On the idle notice, read the unit's `.claude/unit-results/<id>.md` (inside its worktree, if it has one). If it's missing, the child is waiting on a prompt: show the user the attach command.

If `SendMessage` can't reach it, use `Monitor` with an until-loop on `test -f <result file>`, with a timeout of 30 minutes per unit.

## Subagents mode (subagents-only folders, Desktop app, or Lean)
Agent tool call, one per unit:
- description: "[<group>] <id> <slug>"   (shown in the tasks pane)
- subagent_type: builder | designer | tester   (if the project's .claude/agents/ has them)
- model: opus (build) | sonnet (check)
- isolation: "worktree"   (git repo + the unit edits code)
- run_in_background: true   (parallel units)
- prompt: "You are unit <id> of group <group>. Read <absolute path>/units/<id>-<slug>.md and follow it exactly. Write your result to the result file it names, then stop."

To resume a unit after NEEDS_INPUT, use SendMessage with `to` set to the subagent's agent ID (from the launch result) and the one-line answer. The subagent continues with its context intact.
